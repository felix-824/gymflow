# GymFlow production release runbook

Canonical deployment contract for `gymflow` and sibling `gymflow-next`, reconciled
November 2, 2026 (G7B-D). Follow this file for release operations; code wins if it
changes. This document does not authorize deployment or claim infrastructure is ready.
Production infrastructure preparation is the separate G7C phase.

## Scope and document precedence

| Document | Use |
| --- | --- |
| This runbook | Current topology, configuration, release order, recovery and release gates. |
| Both repository READMEs | Entrypoints linking here; not competing deployment procedures. |
| BACKEND_MIGRATION.md, DECISIONS.md, NEXT_STEPS.md, FRONTEND_MIGRATION.md | October migration history. Their deferred schedules/reservations/reviews, USER/TRAINER signup, pre-Gym upload list, absent-frontend and coupled DB rollback claims are not current release instructions. |
| .env.example in each repository | Secret-free variable templates. Backend comments still say nine indexes and omit gym from hard-link targets; current contracts are eleven indexes and four upload targets below. Do not copy a populated local .env. |
| apps/gymflow-api/dev/*_DEMO.md and dev fixture scripts | Development-only content tools, never release migrations or production bootstrap. |
| COMPLETED_TASKS.md | Historical evidence; not an executable deployment plan. |

No environment template or historical document is changed by this reconciliation.
Do not use old migration notes to bypass these release gates.

## Supported topology and edge routing

Run **one Next.js frontend, one API process, one separate batch process**, a writable
transaction-capable MongoDB deployment, and persistent filesystem upload storage.
API and batch use the same intentional production application database. Only API
owns uploads. One batch is required for the supported release: API can start without
it, but cached count/rank reconciliation stops. Distributed batch locking and safe
multiple-scheduler replicas are not implemented. Do not overlap old/new schedulers.

| Public path | Destination |
| --- | --- |
| / and frontend routes/assets, including /_next/* | Next.js, normally internal port 3000 |
| /graphql | API, normally internal port 3007 |
| /uploads/* | API static serving, same API port |
| /health and /ready | API operational routes, same API port |
| No public batch route | Batch internal port, normally 3008; greeting endpoint only, no /health or /ready |

Use a canonical public HTTPS origin and an operator-managed TLS/reverse proxy.
Preserve paths and Origin, Authorization, Cookie, Set-Cookie and
Apollo-Require-Preflight headers. Support JSON POST, multipart uploads and CORS
OPTIONS. Do not cache GraphQL/auth responses or readiness, or log credentials,
request bodies or multipart contents. Restrict direct Internet access to API/batch
ports. Coordinate edge limits with at most five images, 5 MiB each, and API's
30-second HTTP requestTimeout; that is not a resolver cancellation or shutdown
limit. No vendor-specific proxy/container/supervisor configuration is automated
here. No zero-downtime rollout is claimed.

Production refresh cookie is `__Host-gymflow_refresh`: Secure, HttpOnly,
SameSite=Lax, Path=/, no Domain. Preserve attributes; never add Domain or rewrite
Path. Browser Apollo upload/auth traffic uses credentials: include; auth mutations
require Apollo-Require-Preflight: true. A supplied Origin must exactly match
AUTH_ALLOWED_ORIGINS; absent Origin is permitted for server/non-browser requests.
Access tokens stay in memory; refresh sessions persist in Mongo. Same-origin
routing is recommended. Separate same-site HTTPS origins still require exact CORS
and browser verification; cross-site use may lose cookies under Lax. Do not weaken
cookie attributes to compensate for an incompatible routing design.

## Toolchain, environment and secrets

Use Node 22.x in both repositories; Yarn 1.22.22 plus yarn.lock for frontend;
npm 10.9.2 plus package-lock.json for backend. Frontend is Next.js 15.5.28 Pages
Router/React 18.2.0; backend is NestJS 10, Apollo and Mongoose. Install development
dependencies to build. Keep the frontend Toast UI postinstall patch enabled.
Record commit pair, lockfile hashes, tool versions, public build URLs, artifact IDs
and secret/volume version references; never record secret values.

### Frontend build inputs

next.config.js exposes these REACT_APP_ variables publicly through env. Supply both
URLs before building; changing runtime values does not rewrite browser assets.
Rebuild for another public origin. No secrets belong in these values.

| Variable | Contract |
| --- | --- |
| REACT_APP_API_URL | Required production build input: canonical public HTTPS media/API base, e.g. https://gymflow.example; trailing slash normalized away. |
| REACT_APP_API_GRAPHQL_URL | Required production build input: absolute HTTPS URL with endpoint path, normally https://gymflow.example/graphql. |
| REACT_APP_API_WS | Optional exposed legacy input; no active WebSocket connection. Leave unset. |
| NODE_ENV | production for build/start; Next build/start select production when unset. |
| PORT | Runtime frontend port, normally 3000; start --port can specify it. |

libs/config.ts rejects missing/literal undefined URLs, non-HTTPS/relative/malformed
values, surrounding whitespace, credentials, query/fragment and its explicit
loopback host list. GraphQL URL needs a non-root path. Validation does not prove DNS,
TLS or reachability. Check that built browser assets contain the intended URLs.

### Backend runtime inputs

Both production scripts force NODE_ENV=production. ConfigModule reads .env from
process CWD; injected environment takes precedence. It does not automatically select
.env.production. Use the backend artifact root as CWD. Batch consumes Mongo and
batch settings, not API auth/upload configuration.

| Variable | Consumer and contract |
| --- | --- |
| NODE_ENV | Both: production selects production Mongo gates and API security/storage policy. |
| PORT_API | API: explicitly select an internal port, e.g. 3007; fallback 3000. |
| PORT_BATCH | Batch: explicitly select a different internal port, e.g. 3008; fallback 3000. |
| MONGO_PROD | Both: required valid mongodb:// or mongodb+srv:// URI selecting the intentional usable transaction-capable production application DB. Keep the value secret. |
| MONGO_DEV | Development only; not selected by production commands. Never alias production. |
| SECRET_TOKEN | API: independent random secret, at least 32 UTF-8 bytes, not literal undefined. |
| SECRET_REFRESH_TOKEN | API: same minimum, different from SECRET_TOKEN. |
| AUTH_ALLOWED_ORIGINS | API: required comma-separated exact HTTPS frontend origins, without wildcard, credentials, paths or trailing slashes. |
| UPLOAD_ROOT | API: required absolute application directory on persistent storage, not filesystem root. |
| BATCH_DRAIN_TIMEOUT_MS | Batch optional: default 30000 ms; integer 1..300000. |
| BATCH_SHUTDOWN_TIMEOUT_MS | Batch optional: default 60000 ms; integer 1..300000 and strictly greater than drain timeout. |

Supply secrets via protected deployment configuration. No other application production
variables are required by inspected source. Domains/paths are placeholders, not
provisioned infrastructure or credentials.

## Database isolation, transactions and startup writes

**STOP** if development/QA and production targets are ambiguous. Intended DB names:
`GymFlow_dev` for development/QA; `GymFlow` for production. Verify actual selected DB,
cluster identity, environment and grants before any production process starts.
The selector rejects admin/local/config/test and invalid DB names, but does not
enforce literal GymFlow names or compare MONGO_DEV with MONGO_PROD. Different names
alone do not prove different physical clusters or safe permissions.

Never copy GymFlow_dev into GymFlow or run local/demo/QA seeds, test writes, fixture
scripts or ad hoc migrations against production. Keep production credentials out of
development/test shells and .env files. Existing integration tests own disposable
Mongo fixtures; they are not a production verification tool. Public signup creates
USER only; controlled ADMIN bootstrap requires a separately reviewed operational
procedure, not self-signup or an invented seed command.

Production Mongo must be a writable replica set or compatible mongos with logical
sessions and real transaction support; standalone is rejected. Trainer Application
review/promotion, Reservation creation/venue capture, Program create idempotency/Gym
relation changes, Gym writes and schedule persistence use transactions. Ranking/count
caches remain periodically reconciled, without a cross-document transaction guarantee.

Before traffic, verify target identity/network/grants, inspect hello topology
metadata (writable replica-set primary or mongos, sessions and supported wire version),
and confirm FCV/storage-engine transaction support. Startup checks hello (isMaster
fallback), required indexes, then a read-only snapshot transaction querying an
impossible _id match. It requires primary reads, acknowledged writes and compatible
read concern. Read-only transaction success does not prove every business write
permission: validate least-privilege application CRUD, transaction and required
index-creation permissions in the authorized rehearsal. No blanket admin role or
specific Mongo vendor is prescribed.

**WARNING: starting production API/batch is not a read-only preflight.** Both can
create missing correctness indexes. API automatically sets programRevision=0 on
legacy Programs missing it during initialization, after storage checks and before
listening. Batch performs reconciliation writes once running. Approve these effects
with backups and the intended target before starting. No standalone Gym/venue
migration is required below; do not invent one.

## Index verification before traffic

Source: apps/gymflow-api/src/database/mongo-readiness.ts and schemas/*.model.ts.
Production disables general autoIndex/autoCreate and checks **eleven** correctness
contracts; native _id indexes remain. Through approved read-only Mongo administration
tooling, inspect listIndexes on the intended DB and compare ordered keys,
unique/sparse/TTL/partial options and simple/default collation with this table.
Record results before traffic; startup also verifies them.

| Collection | Ordered key | Required options |
| --- | --- | --- |
| programCreateRequests | { memberId: 1, createRequestId: 1 } | unique |
| reviews | { reservationId: 1 } | unique |
| trainerSchedules | { memberId: 1, dayOfWeek: 1 } | unique |
| follows | { followingId: 1, followerId: 1 } | unique |
| likes | { memberId: 1, likeRefId: 1, likeGroup: 1 } | unique |
| views | { memberId: 1, viewRefId: 1, viewGroup: 1 } | unique |
| members | { memberPhone: 1 } | unique, sparse |
| members | { memberNick: 1 } | unique, sparse |
| authSessions | { expiresAt: 1 } | expireAfterSeconds: 0 |
| trainerApplications | { memberId: 1 } | unique; partialFilterExpression: { status: { $in: ['PENDING', 'APPROVED'] } } |
| trainerGymAccesses | { trainerId: 1, gymId: 1 } | unique; partialFilterExpression: { status: { $in: ['PENDING', 'APPROVED'] } } |

Startup can create absent indexes and waits for compatible builds. Duplicates,
incompatible options or missing permissions fail startup; it never syncs/drops
indexes or deletes duplicate records. **STOP** for operator-reviewed repair with
backups; do not use destructive synchronization. Verify the TrainerApplication
partial filter against target Mongo version/FCV. Index names are not fixed.

Verify these declared non-unique indexes for common queries. They are **not**
installed by the eleven-index production gate. Review/provision missing ones
non-destructively in the authorized release plan and assess representative-data
performance; declarations do not prove a production index exists.

| Collection | Declared ordered keys |
| --- | --- |
| gyms | { gymStatus: 1, createdAt: -1, _id: -1 } |
| programs | { gymId: 1, programStatus: 1, memberId: 1 }; { programStatus: 1, programLocation: 1, programType: 1, programCategory: 1 }; { memberId: 1, programStatus: 1, createdAt: -1 } |
| reservations | { memberId: 1, reservationDate: 1 }; { trainerId: 1, reservationDate: 1 }; { programId: 1, reservationDate: 1, startTime: 1 } |
| trainerApplications | { memberId: 1, createdAt: -1, _id: -1 } |
| trainerGymAccesses | { trainerId: 1, createdAt: -1, _id: -1 }; { trainerId: 1, gymId: 1, createdAt: -1, _id: -1 }; { status: 1, createdAt: -1, _id: -1 } |
| reviews | { programId: 1, createdAt: -1, _id: -1 } |

Reservation concurrency relies on service transactions/fences, not a nonexistent
unique slot index. This is a focused query-index inventory, not an audit of every
schema index or production query plan.

## Persistent uploads and static serving

Mount UPLOAD_ROOT independently of artifacts. Runtime API identity must create/read/
write/unlink in root, .tmp and every final directory, with hard-link support on the
same filesystem. Do not mount .tmp separately. Development defaults to resolved
CWD/uploads; that is not a production persistence strategy.

| Exact target | Stored relative path / public URL | Upload roles |
| --- | --- | --- |
| member (profile) | uploads/member/<image> / /uploads/member/<image> | Authenticated USER/TRAINER/ADMIN |
| article (Community) | uploads/article/<image> / /uploads/article/<image> | Authenticated USER/TRAINER/ADMIN |
| program | uploads/program/<image> / /uploads/program/<image> | TRAINER/ADMIN |
| gym | uploads/gym/<image> / /uploads/gym/<image> | ADMIN |

API serves UPLOAD_ROOT via /uploads. Only final JPEG/PNG/WebP paths are exposed with
nosniff; .tmp/non-image paths are blocked. Startup creates/checks root, .tmp and all
four final directories, testing owned hard links, readback and cleanup. Probes do
not inspect/delete user uploads or prove future capacity, permissions or durability.

**STOP** if storage is ephemeral. Mongo can retain paths while redeploy loses image
bytes, breaking profile/Program/Community/Gym references. Verify an owned existing
image survives replacement; monitor capacity/permissions. Back up and restore the
volume with Mongo. Object storage is not a drop-in supported backend. Successful
abandoned/replaced images have no automatic garbage collector; approve reference-aware
retention separately.

## Gym and Reservation deployment compatibility

TG-B1 adds Trainer Gym Access request/history and approved-Gym owner queries.
TG-B2 adds separate ACTIVE ADMIN review/revoke operations and bounded Admin reads.
TG-B3 requires an APPROVED owner/Gym access pair for linked venue writes and public
eligibility. The same access record is transactionally fenced before new bookings
and contends with revocation; previously committed Reservations retain their status
and immutable venue history. Independent/ONLINE Programs do not require Gym access.
No live database/index creation, legacy approval or QA/demo cutover was part of
TG-B1 through TG-B3. Those phases left the normal API stopped pending cutover.
TG-B4's separately authorized development-only fixture is documented in
apps/gymflow-api/dev/TRAINER_GYM_ACCESS_QA.md. It verifies exact GymFlow_dev identity
and known fictional provenance, then uses the real request/moderation lifecycle;
it does not rewrite Programs or migrate real authorization evidence. Production
GymFlow remains outside that procedure. Normal development startup requires the
fixture/idempotency/index/preservation gates described there to pass first.

Gym is independent, Admin-managed and created PAUSED; publish ACTIVE after existing
gym upload references validate. Trainers shown for a Gym derive from eligible
Programs, not an employment/ownership relationship.

Program.gymId is optional: missing/null legacy relations remain valid. ONLINE
Programs cannot reference a Gym. Linked physical Programs must match the ACTIVE
Gym's location/address. Public Programs require ACTIVE Program and ACTIVE TRAINER;
a non-null Gym relation additionally needs an ACTIVE resolvable Gym and current
APPROVED TrainerGymAccess matching Program.memberId + Program.gymId. Missing or
non-approved access hides linked Programs without altering stored Program state.
PAUSED/DELETE or missing linked Gyms also hide them. Gym-derived Trainers still need
at least one eligible Program; access approval alone does not list a Trainer.
Independent Programs remain supported. Public Gym list/detail expose ACTIVE Gyms.

Program create receipts reconcile already committed requests even after later
revocation, without restoring eligibility. Metadata edits, pause and permitted
unlink/ONLINE recovery do not require renewed access to the old venue. Target venue
link/reassignment and Gym-linked reactivation require current approved owner access.
Booking write order remains Members -> Program -> Gyms -> TrainerGymAccess ->
Schedule -> Reservation. The access fence increments only internal __v with
timestamps disabled; it does not rewrite moderation history or venueSnapshot.

New physical bookings capture immutable Reservation.venueSnapshot inside the booking
transaction: Program location/address and optional Gym ID/name. Later Gym/Program
edits do not rewrite that booking-time venue. Legacy absent/null snapshots remain
valid and do not infer today's venue as historical truth.

**No mandatory Gym relation backfill. No mandatory Reservation venueSnapshot
backfill.** No new manual Gym/venue migration is required. The existing automatic
programRevision startup backfill is separate and remains a startup write.
## Liveness, readiness and startup sequence

| API route | Meaning |
| --- | --- |
| GET /health | Unauthenticated liveness: 200 {"status":"ok"}; not a Mongo/storage health assertion. |
| GET /ready | 200 {"status":"ready"} only after bootstrap/storage startup verification, currently connected Mongo and successful read-only ping with 2000 ms timeout; otherwise 503 {"status":"not_ready"}. |

API startup: configuration -> Mongo topology/index/transaction gate -> upload
capability probes -> Nest initialization/programRevision backfill -> listen.
Readiness polls do not rebuild indexes or repeat storage writes; storageReady is
startup state. Shutdown clears readiness in beforeApplicationShutdown, possibly
after Apollo has closed the listener. Connection refusal is expected then; do not
require a final 503. Batch has neither operational route: supervise its process,
internal greeting, job/error logs and completed 00/20/40 cycles separately.

Production GraphQL disables Playground and schema introspection; ordinary operations
and __typename remain available. Unexpected errors are sanitized; expected business
validation/auth/conflict responses remain useful. Do not expose dev diagnostics.

## Graceful shutdown and termination contract

Backend commit 1b115fd489d360fc05fa0d74ee2458e80d8c6ce9 (fix: harden production shutdown lifecycle) supplies this behavior. Both entrypoints enable Nest SIGTERM/SIGINT hooks. Nest ignores repeated/mixed
signals during cleanup; there is no parallel custom app.close()/Mongo-disconnect
signal path. Lifecycle order: module destroy -> beforeApplicationShutdown -> HTTP/
application disposal -> onApplicationShutdown. Nest removes handlers and re-raises
the original signal after success; expected signal termination need not be exit 0.
Thrown cleanup failures are logged by Nest and exit 1. Deliver signals to the actual
Node process, not only a wrapper shell; never signal unrelated development servers.

| Process | Drain and cleanup | Bound/failure semantics |
| --- | --- | --- |
| API | GraphQLModule stops Apollo. Installed HTTP drain plugin stops the listener, closes idle sockets and allows active HTTP up to 10 seconds, then destroys remaining sockets. Nest disposes HTTP; Nest/Mongoose owns connection.close(). Requests finishing in the window retain Mongo access. | Ten seconds bounds HTTP sockets, not all resolver/business work or all resource cleanup. No global API watchdog. Measure a finite supervisor grace covering drain plus cleanup/margin. Socket cutoff does not prove cancellation/rollback; clients can have an uncertain write result. |
| Batch | Controller destroy hook blocks admission, stops cron and waits for admitted jobs while Mongo stays open. Nest then closes HTTP/scheduler/resources/Mongo; final root hook clears the watchdog and reports failure. | Default drain 30 seconds; expiry logs and continues cleanup, then exits 1. In-flight or cron-stop failure also reports exit 1. Default total 60-second watchdog starts in controller destroy; hung cleanup exits 1 after cleanup was requested, with full cleanup no longer guaranteed. |

Batch settings must satisfy BATCH_DRAIN_TIMEOUT_MS < BATCH_SHUTDOWN_TIMEOUT_MS.
Drain expiry does not undo reconciliation writes; partial cached counts/ranks are
repaired by a subsequent normal reconciliation run. Jobs remain BATCH_ROLLBACK/
BATCH_TOP_PROGRAMS/BATCH_TOP_TRAINERS at seconds 00/20/40; the rollback job name does
not mean database recovery.

**Target supervisor grace must exceed the required application shutdown window.**
For batch, exceed the configured total deadline plus signal-delivery/monitoring
margin; for API, exceed measured HTTP drain plus resource cleanup/margin. Do not
start a replacement singleton batch until the old Node process has exited. Rehearse
native signal forwarding, failure alerts and actual grace on the target platform.
Windows tests used IPC-triggered Node signal events; native POSIX production
delivery is not verified. No active WebSocket gateway is registered in the current
application graph; no broader long-lived/upgraded-connection guarantee is claimed.

Normal signal-received/start/success milestone logs are not implemented. Existing
Nest failure logging and fixed batch work/cron-stop/drain/deadline diagnostics are
available. Use supervisor signal/exit records plus listener/readiness/job observation;
do not assume a normal completion log exists. Defaults are not measured workload SLOs.

## Fresh release artifacts and exact commands

Build in an owned fresh checkout/build directory at the approved commit pair, with
adequate disk and target OS/CPU toolchain. Do not reuse local dist/.next. G7B-C found
an October 18 local batch artifact missing current shutdown wiring although source
was fixed. Artifact age/existence is not proof of correctness. Do not build over an
unrelated running watch server or copy its output for release.

Frontend repository, after injecting both public build URLs:

```sh
yarn install --frozen-lockfile --production=false
yarn typecheck
yarn check:graphql
yarn build
```

Backend repository:

```sh
npm ci --include=dev
node node_modules/typescript/bin/tsc -p apps/gymflow-api/tsconfig.app.json --noEmit --incremental false
node node_modules/typescript/bin/tsc -p apps/gymflow-batch/tsconfig.app.json --noEmit --incremental false
npm run build -- gymflow-api
npm run build -- gymflow-batch
```

Verify both dist/apps/gymflow-api/main.js and dist/apps/gymflow-batch/main.js exist
from this build together; verify frontend .next/public/configs and baked public URLs.
Record artifact/lockfile hashes and commit provenance. Inspect fresh shutdown wiring
against both source main.ts files or use existing owned-fixture shutdown tests in
an isolated validation environment. Runtime dependencies/native Sharp must match
target OS/CPU; do not ship Windows native modules to Linux. Promote whole compatible
artifacts. No fresh install/build was run for G7B-D.

Start only in the separately authorized rollout, each as a separately supervised
long-running process with runtime configuration injected:

| Repository/process | Command | Actual entrypoint |
| --- | --- | --- |
| gymflow-next frontend | yarn start --hostname 127.0.0.1 --port 3000 | package start: next start |
| gymflow API | npm run start:prod | cross-env NODE_ENV=production node dist/apps/gymflow-api/main |
| gymflow batch | npm run start:prod:batch | cross-env NODE_ENV=production node dist/apps/gymflow-batch/main |

Set PORT_API=3007 and PORT_BATCH=3008 explicitly in deployment configuration.
nest-cli.json maps builds to apps/gymflow-api/src/main.ts and
apps/gymflow-batch/src/main.ts, which contain shutdown registration. Do not wait for
the API to finish before starting batch; verify API readiness first. Dev/watch
commands are not production commands. No supervisor is automated here.

## Deployment order (future authorized operation)

1. Approve artifact/commit pair, maintenance window, owners and compatible rollback
   pair. Complete fresh target-OS builds and source/fixture release checks in isolated
   environments without production credentials. Resolve failed gates before rollout.
2. Read-only preflight: confirm intended DB/cluster/grants, topology/index metadata,
   DNS/TLS/routes/secrets, ports, persistent volume identity/capabilities/capacity and
   controlled Admin access. Missing indexes require a reviewed non-destructive
   creation/startup plan; no ad hoc data fixes or seeds.
3. Withdraw traffic for maintenance cutover. Stop old API and singleton batch through
   their supervisors, observe cleanup and wait for old processes to exit. Confirm a
   coherent recoverable Mongo + upload backup point before candidate startup writes.
   Rehearse restore beforehand; no overlapping API/batch replacement or zero-downtime
   guarantee is assumed.
4. Mount the same persistent upload volume and install candidate API artifact with
   approved runtime configuration. Start API; require startup gates and /ready 200,
   not just /health. Stop on index, transaction, storage or backfill failure.
5. Start exactly one candidate batch on its internal port after old batch exit.
   Verify process/greeting and error-free completed scheduled cycles with target DB.
6. Start matching frontend artifact using its already-correct baked public URLs;
   verify TLS/proxy/cookie/CORS routing and read smoke checks before general traffic.
   Keep maintenance controls until release owner sign-off.
7. Perform only explicitly approved write checks with designated accounts/records;
   record effects. Admit traffic after required gates/smokes pass. Monitor readiness,
   errors, storage and batch; retain the rollback pair.

## Backup, restore and rollback

**Required operational capability; not automated here:** assign backup owners,
recovery objectives, retention/access controls and a tested restore procedure.
Back up Mongo data/index metadata and the persistent upload volume to a coherent
recovery point. Quiesce API writes and batch if the platform cannot coordinate them.
Mongo-only recovery can restore paths whose image bytes are absent; volume-only
recovery can disagree with Mongo. Record configuration/secret versions securely.
Restore into an isolated target first; verify application compatibility, indexes,
referenced images and auth/session implications. Rehearse volume survival across
app replacement. No backup service/script or completed restore drill is claimed.

For application failure: withdraw traffic, stop candidate API/batch cleanly and wait
for exit; restore known-good compatible frontend/backend artifacts and configuration.
Keep Mongo data/uploads; verify schema/index/secret/public-URL compatibility, start
API -> readiness -> one batch -> matching frontend, then repeat smoke checks.
Application rollback does not undo business writes, indexes or programRevision
backfill. No automatic down-migration exists. Older artifacts may be incompatible
with intervening schema/data changes; approve that assessment before rollback.

Data rollback is a separate recovery decision for confirmed corruption/destructive
change, with explicit accepted data-loss scope. Restore coordinated Mongo/uploads
to an isolated target, verify them, and obtain separate cutover authorization.
Never overwrite live data or delete uploads as an application rollback shortcut.

## Release smoke checklist

Not executed in G7B-D. Record commit/artifact pair, environment, browser/device,
result and evidence. Read checks can increment view counters or normal telemetry;
they mean no deliberate business writes, not a zero-DB-write guarantee. Use
designated accounts and owned records even for read paths.

| Check | Expected result / write classification |
| --- | --- |
| Frontend/locales | /, /kr, /ru and localized direct links load with working assets/navigation; no mixed content, uncaught errors or credential/CORS failures. Read path. |
| Operations | /health 200 {status:ok}; /ready 200 {status:ready}. Controlled Mongo loss -> readiness 503 with liveness 200 only in authorized isolated rehearsal. |
| Session | Existing designated account login, refresh/direct private link and logout work over HTTPS; cookie attributes preserved. Writes auth session state; explicitly approve. Registration is a separate approved USER-account write test. |
| Programs/Gyms | /program, /program/detail?id=..., /gym, /gym/detail?id=... show eligible records, images and Program/Gym navigation; legacy missing Gym relation remains valid. Read path. |
| Community/Trainers | /community, /community/detail, /trainer and /trainer/detail?trainerId=... render existing records and expected pagination. Read path. |
| Admin access | Existing ACTIVE ADMIN can read /_admin/programs, /_admin/gyms and /_admin/trainer-applications; unauthorized accounts cannot. No review/edit mutations in this row. |
| Existing uploads | Known member/article/program/gym /uploads images retrieve and persist across replacement; .tmp/non-image paths blocked. Read path. |
| Batch | One supervised process, internal greeting works, 00/20/40 jobs complete without errors; no duplicate scheduler. Normal reconciliation writes occur. |
| GraphQL policy | No Playground; __schema rejects while ordinary approved operations and __typename work. Read requests. |
| Designated write QA only | Separately approve owned Program create/edit/conflict, Gym create-PAUSED/upload/publish, Trainer Application review, booking/conflict/My Bookings/trainer transitions, completed-review uniqueness and Community writes. These change data; never use unrelated production records or assume cleanup reverses all side effects. |
| Browser/mobile | Repeat critical discovery/session/booking/navigation at narrow and desktop sizes; booking is an approved write test. Earlier responsive QA is not target-release proof. |

## Release gates and evidence

Code readiness does not equal production infrastructure readiness. Prior local
verification is bounded evidence; code/dependency/platform changes require suitable
reruns. Do not add repeated tests to unique totals.

| Code-verified evidence | Scope/limitation |
| --- | --- |
| G7B-A, November 1 | API/batch typechecks/builds and scoped lint passed; 29 unit suites/1028 tests + 24 integration suites/1087 tests on disposable fixtures, including 17 shutdown unit checks and 10 child cases. Historical, not rerun for G7B-D. Applying source then triggered an existing API watch reload; no claim the dev API never restarted. |
| G7B-C, November 2 | 62 tests across six suites, both typechecks, isolated API/batch builds and scoped lint passed. First child attempt: 9 passed, first API startup exceeded readiness timeout; unchanged isolated rerun: 10/10 passed. Windows IPC signal events; no native target POSIX proof. |
| Current source compatibility | Optional Program.gymId and Reservation.venueSnapshot; no mandatory Gym/venue backfill. Ten correctness index contracts plus declared Gym/Program/query indexes inspected during G7B-D. |
| Frontend evidence | G7B-B responsive phase closed; earlier local production build/start/URL checks exist. Fresh installation/target-OS build remain gates; no frontend build/browser QA in G7B-D. Known legacy migration assertion issue is outside this phase. |
| G7B-D validation | Documentation/source command/path/env/index cross-check and diff/protected-hash review only. No app source changes, DB access, seeds, production tests, provisioning or deployment. |

All target-infrastructure gates remain unchecked until actual release evidence exists:

- [ ] Approved artifact/commit pair, lockfiles, owners, rollback pair and release QA.
- [ ] Fresh pinned-toolchain install/build on target OS/CPU, both backend main artifacts,
      correct frontend baked URLs and sufficient build/runtime disk capacity.
- [ ] DNS, HTTPS/TLS, routing/header preservation, exact CORS and real browser Secure/Lax
      cookie persistence; direct internal ports restricted.
- [ ] Independent production secrets and controlled Admin access; no dev credentials,
      seed/test tools or GymFlow_dev alias in production configuration.
- [ ] Actual GymFlow DB/cluster identity, grants, transactions/topology/FCV, eleven correctness
      indexes and reviewed query indexes; no unapproved destructive repair.
- [ ] Persistent UPLOAD_ROOT identity, API permissions/hard links/capacity, all four
      categories retrievable and retained across application replacement.
- [ ] Coherent Mongo/upload backups, successful isolated restore and application rollback
      rehearsal, recovery owners and accepted recovery objectives.
- [ ] Native SIGTERM/SIGINT forwarding to Node on target OS, measured API cleanup grace,
      batch grace beyond total deadline/margin, failure alerts and replacement waiting
      for old singleton exit. Normal milestone logging is limited.
- [ ] API readiness after startup gates; one batch with observed completed cycles;
      frontend release smoke and separately approved designated write QA signed off.

**STOP** on wrong DB/cluster, incompatible indexes/transactions, missing durable
storage, duplicate batch, failed readiness, unverified recovery or failed mandatory
checks. Keep traffic withdrawn; do not improvise a migration or broaden G7B-D into
infrastructure preparation/deployment.

## Source map for future reconciliation

Paths are backend-relative unless marked frontend; API source abbreviations below
are relative to apps/gymflow-api/src.

| Area | Sources |
| --- | --- |
| Scripts/build | package.json; nest-cli.json; frontend package.json, next.config.js, libs/config.ts |
| HTTP/probes (API source) | main.ts; operations.controller.ts; operations.service.ts |
| Mongo/indexes | apps/gymflow-api/src/database/mongo-readiness.ts; apps/gymflow-api/src/schemas/*.model.ts |
| Auth/uploads (API source) | libs/auth.config.ts; libs/upload-storage.ts; libs/upload.ts; components/auth/auth.service.ts |
| Gym/venue (API source) | libs/program.validation.ts; libs/program.aggregation.ts; libs/gym.aggregation.ts; libs/reservation.create.validation.ts; libs/reservation.validation.ts; components/gym/gym.service.ts; components/program/program.service.ts; components/reservation/reservation.service.ts; components/trainer-application/trainer-application.service.ts |
| Batch | apps/gymflow-batch/src/main.ts; apps/gymflow-batch/src/batch.controller.ts; apps/gymflow-batch/src/lib/shutdown.config.ts |
| Shutdown fixtures | apps/gymflow-api/test/batch-shutdown.spec.ts; apps/gymflow-api/test/shutdown.integration-spec.ts; apps/gymflow-api/test/fixtures/shutdown-child.cjs |
