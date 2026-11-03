# Existing Program / revoked venue manual QA

Development-only companion to TG-B4. Creates one clearly marked `Revoked Venue QA Program` for existing fictional Trainer `g4f_jiwon` at Haeon Training Suyeong, through real submit, approval and Program-create services. It leaves the new access **APPROVED** so the Admin UI revocation can be performed manually.

From the backend root:

```powershell
node -r ts-node/register -r tsconfig-paths/register apps/gymflow-api/dev/revoked-program-qa.ts
node -r ts-node/register -r tsconfig-paths/register apps/gymflow-api/dev/revoked-program-qa.ts --apply
```

The first command previews without writes. Both reject production, require exactly `GymFlow_dev`, verify fictional identities, existing critical indexes and transaction topology, and share the TG-B4 CLI lock. Providers are compiled without application initialization; no startup/backfill, server, index repair, seed replay, new identity, password change or fixture asset is created. No production connection is constructed. Never run the broader TG-B4 fixture to reset this manual QA workflow.

The fresh attempt links to the latest REVOKED access with `previousAccessId`; old audit fields/reasons/timestamps remain untouched. A stable Program creation receipt prevents duplicate Programs and duplicate owner-count increments. Original Pilates/Mobility Programs are read and checked for preservation. The QA Program reuses an existing Jiwon Program image, uses Haeon's exact BUSAN/address, PT_1ON1, REHAB, KRW 30,000/session, 50 minutes, capacity 1, and a description explicitly marking fictional QA.

Run a second `--apply` immediately after preparation: counts must all be zero and IDs unchanged. If the owned request is PENDING after interruption, it can resume approval; an existing approved request can resume Program creation. Colliding/unowned operational requests, Program-name/receipt conflicts and changed fixture drafts stop without overwriting them.

After manual revocation, rerunning preserves the ACTIVE Program and REVOKED history and reports `MANUAL_REVOKED`; it **never** automatically reapproves, replaces or unlinks that fixture. A new manual QA cycle requires a separately reviewed task. Setup performs no reservation/booking mutation; only the normal Program creation counter and internal transactional contention versions change alongside the new access/Program/receipt.

## Manual sequence

1. Before revocation, sign in as Jiwon. Confirm Haeon in Current access and the approved Gym selector. Open `/_admin/gym-access/detail?id=<accessId>` as Admin and confirm the new request is APPROVED, separate from both older revoked attempts.
2. Open `/mypage?category=addProgram&programId=<programId>` as Jiwon. Confirm the named QA Program is ACTIVE, linked to Haeon, BUSAN, with the stored address. Leave both original Programs unchanged.
3. As guest/USER, confirm `/program/detail?id=<programId>` is publicly eligible. While still approved, read `getProgramAvailability` for a future date and record an available slot if the existing schedule provides one; do not create a booking or change schedules just for setup.
4. As Admin, revoke **only the new approved access** with a clear manual-QA reason. Do not change the Program lifecycle or venue.
5. As Jiwon, refresh Gym Access: Haeon is in Revoked history, absent from Current access and new Program approved choices. Existing Program edit still identifies the historical linked Haeon venue and explains unavailable access; it must not silently unlink it or authorize a new assignment there.
6. Confirm the stored Program still exists with `programStatus=ACTIVE`, the same `gymId`, BUSAN and exact address. Public eligible list/detail and availability must now exclude/reject it.
7. From an authenticated ACTIVE USER session, send the normal backend mutation using the Program ID and otherwise available future slot recorded in step 3. The backend must reject it, with no new Reservation retained. If the existing schedule offers no slot, use a syntactically valid future date/start time and check specifically for the venue-authorization rejection: the current backend fences Gym access before weekday/slot checks. A guest, date or schedule error alone does not prove this fence. A hidden frontend button alone does not prove enforcement.

```graphql
mutation CheckRevokedBooking($input: ReservationInput!) {
	createReservation(input: $input) {
		_id
	}
}
```

Variables: `{"input":{"programId":"<programId>","reservationDate":"<recorded or future YYYY-MM-DD>","startTime":"<recorded or valid HH:mm>"}}`. Use the normal authenticated request headers; do not paste credentials into scripts/reports. A guest/Trainer authentication rejection is not the requested venue-authorization check.

8. Confirm both older revoked attempts, the new revocation audit, the two original Programs and any pre-existing Reservations/venueSnapshots/history remain intact. Setup creates no persistent Reservations.

Automated coverage: the companion `revoked-program-qa.spec.ts` uses only an owned disposable replica set for dry-run safety, one-time creation, byte-identical replay, interrupted-request resume, preserved old history/Programs, completed manual revocation and production guards. Existing TG-B1/B2/B3/Program-Gym suites cover booking authorization, revoke-versus-booking concurrency, eligibility and reservation snapshot preservation. No generated execution report/log belongs in Git.
