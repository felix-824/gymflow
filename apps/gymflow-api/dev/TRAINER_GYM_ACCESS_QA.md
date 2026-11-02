# Trainer Gym Access development cutover

This fixture creates explicit **DEVELOPMENT / QA DEMO** permission states for known fictional data. Existing Program/Gym links are not verification evidence. It never runs against production `GymFlow` and never approves arbitrary database pairs.

Run from the backend root, using the existing development environment:

```powershell
node -r ts-node/register apps/gymflow-api/dev/trainer-gym-access-qa.ts
node -r ts-node/register apps/gymflow-api/dev/trainer-gym-access-qa.ts --apply
```

The first command previews without database writes or index creation. Both commands require an explicit non-production `GymFlow_dev` URI and verify the connected database name. They never construct/connect a production client. Application bootstrap and startup backfills are never executed. A local exclusive lock prevents overlapping CLI runs.

This is a separate narrowly scoped access cutover because replaying the older Gym/Home fixtures could affect profiles, images, Programs or counters. It reuses their source definitions and stable identity conventions:

- G4F Trainers use fixtureIdentity; G4F Programs use their member/createRequestId receipt, not guessed random Program IDs.
- Home Trainers/Programs use demoId and the source-defined names/bios.
- Gym detail uses the G6H stable IDs and Program plan.
- All seven expected Gym identities, lifecycle states, locations, addresses and fictional markers are checked.
- Unknown Programs/Gyms, wrong ownership, missing receipts/revisions, unexpected access pairs/history, duplicate operational pairs, incompatible indexes or unavailable review identity block before fixture changes.

The current explicit review actor is development Admin `6ae6e5a9f321162ff6f180e9` (`Admin`), revalidated ACTIVE ADMIN by the real domain services. The old `g4f_fixture_operator` is currently USER and is left unchanged. No role promotion, password change or new Admin creation is performed. G4F Haneul's display name is currently Sanches; stable ID/nickname/fixture marker establish provenance, and that display name is preserved.

The verified current dataset has 10 ACTIVE Programs: 8 linked physical Programs, 2 ONLINE Programs. Seven required APPROVED pairs:

| Trainer | Gym |
| --- | --- |
| Luca Marin | Aerin |
| Luca Marin | Naru |
| Jiwon Baek | Aerin |
| Jiwon Baek | Naru |
| G4F Haneul / current display Sanches | Aerin |
| Daniel Park | Aerin |
| Mina Han | Aerin |

Four separate Jiwon UI cases do not alter any Program:

| Gym | State | Purpose |
| --- | --- | --- |
| Yeoul | APPROVED | Approval alone must not derive a Trainer at an empty Gym. |
| Onmul | PENDING | Request/queue UI. |
| Sori | REJECTED | Reason/history/reapply UI. |
| Haeon | REVOKED | Approval plus separate revocation/history UI. |

Moru stays PAUSED, with no access record. The fixture does not activate it or invent an earlier approval there. ONLINE Programs need no access. Unrelated accounts without demo Programs are not granted permissions.

All records use FACILITY_PERMISSION; no employment relationship is implied. Request notes and terminal reasons explicitly identify fictional QA rather than real verification. Execution uses real TG-B1 submit and TG-B2 review/revoke methods, so schema validation, review identities/times, native timestamps, current role/Gym checks, contention and operational uniqueness remain authoritative. Each domain step is transactional; there is no broad seed replay or global cleanup. Only Member/Gym internal __v contention versions may change, never their business fields/counters.

The first empty-history run creates 11 attempts, reviews 10 and revokes 1, yielding 8 APPROVED, 1 PENDING, 1 REJECTED and 1 REVOKED. Second execution reuses all 11 with zero writes or index changes. Matching owned PENDING work can resume. Owned terminal attempts remain immutable; renewed approvals create linked attempts via previousAccessId. Unexpected manual history is preserved and blocks reconciliation; an APPROVED record is never rewritten to PENDING/REJECTED to force a QA state.

Only missing declared TrainerGymAccess indexes may be created after all provenance/history/topology gates pass. Existing critical indexes must already be compatible; nothing is dropped/synchronized or deleted to make indexes fit. Critical correctness count remains 11.

Before normal API startup, verify a successful first run, byte-identical second run, compatible indexes, unchanged Program/Reservation/history hashes, zero Programs missing programRevision, exact development configuration, protected hashes and an unused API port. Normal development startup is separately gated and must target GymFlow_dev. Existing startup revision code must match zero documents; confirm hashes after startup. Booking checks should be read-only; do not create persistent Reservations for smoke verification. No production cutover is authorized by this fixture.
