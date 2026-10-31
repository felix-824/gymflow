# G6H Gym Detail development data polish

Run from the backend repository with the existing local uploads available:

```powershell
node -r ts-node/register apps/gymflow-api/dev/gym-detail-demo.ts
node -r ts-node/register apps/gymflow-api/dev/gym-detail-demo.ts --apply
```

Preview is read-only. Apply refuses production, a URI without the exact database
GymFlow_dev, a production alias, or a different actual connected database.
It never connects to MONGO_PROD. No application bootstrap, indexes, API changes,
fixture replay, engagement, frontend changes, or new members are involved.

## Audit and intended changes

Jiwon Baek (35967ff0df3e30b94b067009 / g4f_jiwon) has an empty memberImage;
the shared TrainerCard correctly selects its fallback. Enrich only that empty
field with the visually inspected, existing uploads/member/jesica.png.
Identity, password, status, timestamps and relationships are preserved.

The original gym-qa-fixtures.ts gymPlan uses images.slice(0, count) for every
venue, so all six ACTIVE Gyms use the same squat cover and mixed galleries.

Original ordered image aliases (all under uploads/gym/):

- S: e121fa1f-a576-4b87-b27d-9e6e3eaab42f.jpg
- D: ff62d1d9-70e1-4f61-bbe3-62f8daa351d1.webp
- B: 7a9f454c-27d8-4d05-b7cd-72394fd007f7.webp
- P1: c2d32cf0-5ec6-4206-98ef-c25fb127ed6e.webp
- P2: fd4e7aef-e536-4f55-88de-7e6777984a4e.webp

| ACTIVE Gym | Before gallery | Programs/trainers before | After ordered gallery (uploads/gym/) |
| --- | --- | --- | --- |
| Aerin Movement Seongsu | S,D,B,P1,P2 | 6/5 | e121fa1f-a576-4b87-b27d-9e6e3eaab42f.jpg |
| Naru Strength Yeonnam | S,D | 1/1 | c16ed3d1-0031-4668-82a1-f3930d2a4de7.png; 994e6e35-37ad-4f64-88cb-fcf05d971863.png |
| Onmul Pilates Bundang | S,D,B | 0/0 | e7444df9-3176-485b-8cb4-1e5872e051f3.png |
| Sori Balance Songdo | S | 0/0 | c2d32cf0-5ec6-4206-98ef-c25fb127ed6e.webp; fd4e7aef-e536-4f55-88de-7e6777984a4e.webp |
| Haeon Training Suyeong | S,D,B,P1 | 0/0 | 9a29f52c-9282-4aa3-801d-29ce51ffc2c0.jpg |
| Yeoul Movement Gijang | S | 0/0 | 4c7d17aa-d45d-4b91-83e0-57e3c96e1a4a.png |

Naru's two photos show matching strength equipment/coaching surroundings.
Onmul uses a bright reformer studio; Sori keeps a matching green reformer pair.
Haeon uses indoor group training; Yeoul uses bright mat movement.
Aerin retains its original strength-space image. No fabricated venue photography
claims are made: these are fictional development venues and illustrative local assets.
Short galleries avoid unrelated fitness genres and portrait-only covers.

Immutable byte-for-byte local copies, in the same order as the five new paths above:

1. uploads/program/a449df9e-9a64-4ec3-837f-d3beaf52847f.png
2. uploads/program/92c3616b-f4db-4ce1-be90-eb385d514475.png
3. uploads/program/68ed1d3c-4edd-4271-8e3a-c081e36a7f96.png
4. uploads/article/831db832-6bca-43c6-84ab-54da3185a0d9.jpg
5. uploads/program/740a6fc2-011a-4431-b9aa-5e00f56353c6.png

The indoor group-training article image was visually inspected for fitness-center
context. Legacy real-estate images and individual dumbbell portraits were rejected.
All approved source digests are pinned. Destination filenames are deterministic
UUIDv4-shaped names, preserve the original encoding/extension, and use exclusive
publication without overwrites. Uploads remain ignored runtime files.

## Relationship and transaction contract

Create only Program c261ecdd18a34a87e7314b3f:
Personal Strength Practice at Naru, ACTIVE PT_1ON1/MUSCLE_GAIN, SEOUL,
65,000 KRW, 50 minutes, capacity 1. Location/address exactly match Naru.
Owner: existing Luca Marin / luca_marin (107b8d89823e06dc2aad04f4).
His ACTIVE Program counter changes 1 to 2 in the same transaction.
His original Aerin Program is untouched. Naru's existing Jiwon mobility offering
is untouched. Naru becomes two Programs/two trainers through the existing
ACTIVE Program aggregation; no direct trainer/Gym association is created.
ONLINE Programs remain untouched with null gymId.

All target identities, original/desired image arrays, original ownership sets,
ACTIVE counters and Naru relationships are checked before any database write.
Schema validation runs disconnected. Existing edits, missing fixtures, title/ID
collisions and unexpected relationships fail closed. One transaction changes
six image arrays (+Gym metadata revision/version/timestamp), Jiwon's image,
and Luca's counter/timestamp, and inserts the one schema-defaulted Program.
Naru also takes the same __v venue fence used by ProgramService.
No counter/rank/engagement is fabricated.

The original G4/G6 seeds intentionally refuse edited records; do not rerun them
to undo this deliberate enrichment. Their existing records and public domain
contracts remain intact. Use this G6H script for subsequent G6H previews/reruns.

Files and MongoDB cannot share a transaction: verified immutable images are
published after preflight and before database writes, so committed rows always
have available assets. A database failure leaves no partial related database
writes; safe unreferenced immutable copies may remain. On an uncertain commit,
inspect read-only before rerunning; copies are retained to avoid broken references.
No automatic retries or broad cleanup occur.

## Verification and manual QA

Focused tests use only their own disposable MongoDB replica set and cover
preview, both target guards, edited-record conflicts, full database rollback,
preservation, real derived-trainer aggregation, and an unchanged second run.
Missing/changed sources and legal/distinct Gym image paths are also checked.

Recheck http://localhost:3000/gym and Naru:
http://localhost:3000/gym/detail?id=6ae59271fa63c8fdc03e4106

Check Naru's two-image gallery, two physical Program cards, Jiwon and Luca
portraits, and existing Program/Trainer links. Check all other ACTIVE Gym galleries,
tablet/mobile crops, and Aerin's original offerings. No design/layout changes.

## Validated execution (November 1, 2026)

Both applications stayed on their existing processes (3000 / PID 15668,
3007 / PID 29888); no servers were restarted. The configured NODE_ENV was unset
(the development branch); both the URI and actual connection selected GymFlow_dev.
Production was never connected to.

- First apply: one Program created; six Gym records, Jiwon's image and Luca's
  counter updated (eight records); five immutable local image copies created;
  no conflicts/skips.
- Second apply: zero creates/updates; nine target records and five copies reused;
  full database and upload snapshots unchanged.
- All 15 collections compared before/after, preserving every original record/field
  outside the declared allowlist. Members 10 to 10, Gyms 7 to 7, Programs 9 to 10.
  Original Programs, PAUSED Gym, G5 login identity, community records, auth sessions,
  reservations, reviews, history and engagement were unchanged.
- All 87 existing upload files preserved byte-for-byte; exactly five new copies.
- Six ACTIVE Gyms, six distinct primary images; eight live public catalog
  search/location/amenity/sort/pagination cases unchanged. Updating image metadata
  naturally advances updatedAt; no ordering/filter implementation changed.
- Public API: Naru two physical Programs/two derived ACTIVE trainers, matching
  venue fields. Twelve relevant image URLs returned HTTP 200, image content types,
  and bytes matching local files. The actual shared TrainerCard rendered both live
  trainer image URLs without the fallback; no browser visual inspection is claimed.
- Backend: 81 tests across G6H/G4/G6E/G6F seed suites (21 focused G6H tests);
  147 Gym, Program/Gym, Trainer migration and member privacy integration tests.
- Frontend: 33 catalog, 46 detail groups and 80 migration checks passed.
- Backend API/batch, targeted seed/tests and frontend TypeScript passed.
- All 67 frontend GraphQL documents validated against the healthy local schema.
- Scoped non-fixing lint passed with zero errors/warnings; diff checks passed
  excluding the pre-existing protected documentation edit.
- Existing Yarn license/punycode and Prettier configuration notices are inherited.
- Runtime files are ignored and excluded from the focused source commit.
