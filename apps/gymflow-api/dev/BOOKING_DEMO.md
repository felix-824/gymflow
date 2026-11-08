# Booking demonstration fixtures (development only)

This standalone tool prepares the smallest useful existing cohort. It is never
loaded by API/batch startup. It imports explicitly fictional booking history;
it does not claim real attendance, purchases or customer endorsements.

The first execution is **preview only**. Application to the actual development
database requires separate human approval after reviewing the complete preview.
Do not stage, commit or push as part of this implementation phase.

## Verified cohort

| Role    | Existing identity                                            | ID / offering              |
| ------- | ------------------------------------------------------------ | -------------------------- |
| USER    | GymFlow QA User (`g4f_userqa`)                               | `98ef3618016466993c761379` |
| TRAINER | Sanches (`g4f_haneul`)                                       | `a7e0efe682739c2d32a78599` |
| Program | Strength Foundations, PT_1ON1, 50 min, capacity 1            | `6ae59274fa63c8fdc03e413e` |
| TRAINER | Jiwon Baek (`g4f_jiwon`)                                     | `35967ff0df3e30b94b067009` |
| Program | Controlled Movement Pilates, GROUP_CLASS, 50 min, capacity 6 | `6ae59274fa63c8fdc03e4148` |
| Gym     | Aerin Movement Seongsu (ACTIVE)                              | `6ae59271fa63c8fdc03e40fc` |

Both trainer-to-Gym relationships must remain APPROVED. Program ownership,
ACTIVE USER/TRAINER accounts, ACTIVE offline Programs, venue address/location,
parent existence and parent creation chronology are checked on every invocation.
No account, credential, Program, Gym or access relationship is created or repaired.
Existing development login helpers/documentation remain separate; this tool never
logs in, issues tokens or changes passwords. Only Jiwon's existing dedicated
trainer-login helper is documented in this repository; Sanches access depends on
the operator's existing account credentials. No new credentials are fabricated.

## Exact fixture plan

Provide explicit `--window-start YYYY-MM-DD` (an open future day) and
`--history-date YYYY-MM-DD` (an already-ended open day). Neither date rolls forward
silently. The preview lists all documents, ObjectIds, dates, times, snapshots,
insert/reuse actions, free slots, proposed metadata updates and the plan digest.

For the initial preview use **2026-11-09 through 2026-11-15**, with history on
**2026-11-06**. All times and timestamp interpretation use **Asia/Seoul**.

- Exactly 14 recurring weekly schedule rows: both trainers MON-SAT 09:00-14:00;
  SUN unavailable with no times. The schema has no effective-date bounds: these
  weekly schedules continue beyond the seven-day demonstration window until the
  trainers change them. Existing Gym hours must accommodate every open day.
- Four reservations, all owned by the existing QA USER:
  - Jiwon, window start 09:00-09:50, PENDING.
  - Sanches, window start 10:40-11:30, CONFIRMED.
  - Jiwon, history date 09:00-09:50, COMPLETED, with the representative review.
  - Sanches, history date 10:40-11:30, COMPLETED, intentionally unreviewed so
    Human QA can exercise legitimate review creation.
- One rating-5 review: "Development example: clear Pilates guidance and thoughtful movement progressions."
- Each reservation carries the immutable current Gym ID/name and physical Program
  location/address snapshot. The special request explicitly labels it fictional.
- Six 50-minute slots per open day. Future examples consume one PT slot and one
  group seat; numerous slots remain for REAL USER booking through the unchanged UI/API.

### Historical validation, without changing production rules

These are **historical fixture imports**, not calls to the live create-reservation
endpoint pretending that a past booking starts in the future. No clock override,
mock, production service edit or invalid status transition is used by the tool.

Schedule rows and reservation creation timestamps are anchored to 08:00 on the
day preceding `history-date`; all source entities must already exist by then.
The existing `assertReservationInput`, `deriveReservationInterval` and
`assertWeeklyTrainerSchedule` validate input, interval alignment, capacity and
future-start rules at that explicit historical creation instant. The existing
`assertTrainerReservationTransition` validates PENDING -> CONFIRMED one minute
later, and CONFIRMED -> COMPLETED at 14:30 on the ended history date. A completed
fixture is never future-dated. Review creation is at 15:00 after completion.

Actual Mongoose schema validation (including pre-validation hooks) runs on every
planned document. Review checks reproduce the current service's completed-owned-
reservation, active eligible author, existing trainer, unchanged Program ownership,
matching references and one-review-per-reservation conditions, plus timestamp
chronology. Existing natural-key/ID collisions, edited fixtures, other bookings,
overlap/capacity conflicts or existing reviews abort the plan; no overwrite occurs.
Disposable tests additionally exercise the **actual** AvailabilityService,
ReservationService, ReservationTrainerService, ReservationUserService and
ReviewService against the resulting fixtures, including duplicate/ineligible review
rejection and the unreviewed completed example.

## Target guard and preview

Run from the backend repository with its existing Node/ts-node dependencies.
Never paste a populated Mongo URI into a command, log or report. The script reads
`MONGO_DEV` internally from existing `.env`; it never connects to `MONGO_PROD`.

The executable requires all of:

1. Exact `NODE_ENV=development` (unset/test/production are refused).
2. Explicit `BOOKING_DEMO_CONFIRM=development-only`.
3. `BOOKING_DEMO_TARGET` equal to the reviewed source pin below.
4. MONGO_DEV canonical SRV host (or sorted seed hosts) + exact database hash equal
   to that pin, with actual connected client and database matching it as well.
5. Exact database `GymFlow_dev`, distinct from any configured production target.

Approved development fingerprint (SHA-256; contains no credentials):
`c9076d8ddcc298cb64813608fdcd4c984291c7530b05a191dc03e5dc13a7a3b7`

This pin was verified from the existing development configuration and existing
cohort. A name containing "dev" does not authorize another server. Changing the
target requires a reviewed source pin change; there is no CLI pin override. DNS,
TLS and Mongo authentication still establish server identity; the hash is an
operator target pin, not a replacement for those mechanisms.

```powershell
$env:NODE_ENV = 'development'
$env:BOOKING_DEMO_CONFIRM = 'development-only'
$env:BOOKING_DEMO_TARGET = 'c9076d8ddcc298cb64813608fdcd4c984291c7530b05a191dc03e5dc13a7a3b7'
node -r ts-node/register apps/gymflow-api/dev/booking-demo.ts --window-start 2026-11-09 --history-date 2026-11-06
```

Preview is the default. It disables autoCreate/autoIndex, never initializes or
saves models, and never bootstraps AppModule/DatabaseModule or schedulers. It
compares SHA-256 digests of **all collection documents, collection metadata and
indexes** before/after; only digests are emitted, never credentials/session data.
Command monitoring reports command names and the number of mutation commands.
Any concurrent data change invalidates the preservation proof and fails preview.
Inspection refuses collections above 20,000 documents rather than scanning without
a bound. Use a quiet development window for the proof.

## Later apply — only after explicit human approval

**Do not run this in the first execution.** The operator must review the exact
preview and explicitly approve it before adding these arguments to the same
command with unchanged dates:

```text
--apply --approve-plan <exact digest from the approved preview>
```

The tool re-plans and verifies the digest before and inside one snapshot/majority
transaction. It inserts only missing owned deterministic documents. All managed
fields must match to reuse existing fixtures. Real booking services legitimately
increment `__v`, so that field alone is ignored for fixture identity comparison.
Re-running unchanged arguments creates no duplicates or updates. Human edits to
fixture statuses, schedules or reviews cause a safe refusal rather than reset.

When inserting, the transaction increments **only `__v`** on its related source
documents as concurrency fences, matching the production contention convention.
Initial plan: 3 selected Members, 2 selected Programs, 1 selected Gym and 2 selected
APPROVED accesses (8 version increments). No business fields, credentials or
timestamps change. Matching previously installed schedule rows also receive a
version fence if a partial plan needs new records. All such metadata updates are
listed in preview. A no-insert repeat performs zero version writes. Unrelated rows
are never written. Failure rolls back inserts and fences together.

No collections/indexes are created by the tool. It expects existing production-
equivalent collections and unique schedule `(memberId,dayOfWeek)` / review
`reservationId` indexes. Do not use syncIndexes or start the application to repair
an unexpected target. Preview/approve a fresh plan after resolving any collision.
There is no cleanup/delete/reset mode. Do not apply a new window casually: different
explicit dates intentionally form a new reservation namespace. Review the full
additive plan and its free slots first.

## Disposable verification

```powershell
$env:MONGOMS_RUNTIME_DOWNLOAD = 'false'
node node_modules/jest/bin/jest.js apps/gymflow-api/test/booking-demo.spec.ts --runInBand
node node_modules/jest/bin/jest.js --runInBand --testPathPattern='(availability|trainer-schedule|reservation|review)\.spec\.ts$'
node node_modules/jest/bin/jest.js --config apps/gymflow-api/test/jest-integration.json --runInBand --testPathPattern='(availability|trainer-schedule|reservation.*|review)\.integration-spec\.ts$'
```

The focused suite owns a loopback MongoMemoryReplSet 8.2.6 using the cached binary.
It never loads `.env` or falls back to an application database. Its injected target
pin is only for that owned replica set; the executable always uses the fixed
development source pin. Do not point test infrastructure at live business data.

After later authorized application, Human QA should book a free future slot using
the existing QA USER, inspect My Bookings, manage Jiwon's pending reservation using
the existing trainer login, view completed history, and review Sanches's unreviewed
completed fixture. Auth/session and all reservation eligibility rules stay intact.
