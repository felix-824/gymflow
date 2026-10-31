# Homepage trainer demo (development only)

Preview from the backend root:

```powershell
node -r ts-node/register apps/gymflow-api/dev/home-trainer-demo.ts
```

Add --apply to create four profiles and four Programs atomically. The command
requires NODE_ENV other than production and an explicit GymFlow_dev URI in
MONGO_DEV; a production alias targeting that database is refused. It independently
checks the connected database before each insert and transaction commit.
It does not bootstrap Nest, execute batch jobs, run broad fixtures, build indexes
or touch existing records.

Deterministic IDs are namespaced gymflow-home-trainer-demo-v1. Existing matching
records are reused without writes, including password/timestamps. Nickname, phone,
ID, edited profile/Program or ownership collisions abort the transaction.
Passwords are schema-required: bcrypt uses the application's genSalt convention
with discarded random inputs. These public demo profiles are not login fixtures.

Four existing, visually reviewed local upload portraits are required, with exact
SHA-256 checks. There are no downloads, generated portraits or placeholders.
The existing local filenames john.png and the UUIDs are storage names, not
profile identities. Program images also reuse existing uploads. Missing assets
refuse execution. The three physical Programs reference the existing ACTIVE Aerin
venue; the ONLINE Program has ONLINE location and gymId null. Existing ownership,
reservations, reviews and Gym records are preserved.

Ranks 20 / 18 / 16 / 14 are explicit, modest development presentation values.
They put the demos ahead of the current rank-zero QA accounts without inventing
views, likes, followers or reviews. Each memberPrograms value is backed by one
actual ACTIVE Program. The normal batch job replaces cached ranks using its
formula; this seed does not change that production behavior. If batch/manual
edits change seeded fields, a repeat refuses to overwrite them. Re-audit before
any further development-data repair.

The uploads are existing local storage prerequisites, not newly tracked assets.
Do not run against GymFlow or ship this command as a production migration.
