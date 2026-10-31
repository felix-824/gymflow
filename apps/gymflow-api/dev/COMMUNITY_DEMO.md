# Development Community demo

From the backend root, preview without writing:

```powershell
node -r ts-node/register apps/gymflow-api/dev/community-demo.ts
```

Add --apply to insert four original editorial articles and their single USER
author in one transaction. Repeat execution verifies/reuses existing records
without updates, new passwords or duplicates. Results include created, reused,
author counts and skipped/conflicted counts; errors abort and exit nonzero.

The guard reuses the existing trainer demo's tested development-only target and
actual connected-database checks. NODE_ENV production, a target other than
GymFlow_dev or a production URI aliasing that database are refused. No connection
to GymFlow is made. No application bootstrap, broad fixture, automatic index
creation, batch task, frontend changes or production migration is involved.

Existing legitimate trainer authors cannot be used while preserving all current
Member documents: article creation normally increments memberArticles. Instead,
Movement Journal is one explicitly fictional editorial USER, with memberArticles
backed by exactly four ACTIVE articles in the same transaction. It is not a
testimonial or an official production announcement. The schema-required password
uses the existing bcrypt/genSalt convention with a discarded random input.

Stable IDs use gymflow-community-demo-v1. Nickname/phone, ID, duplicate title,
edited article/revision, partial dataset and author-count conflicts fail closed.
Unrelated documents and existing engagement on these articles are never reset.
Article __v starts at zero (GraphQL articleRevision). Static dates order the
Community createdAt/DESC list. No views, likes or comments are fabricated.

Two NEWS, one FREE and one TIP are intentional: Home queries NEWS and FREE and
interleaves at most three results; it does not query TIP or SUCCESS_STORY.
All initial views are zero, so the existing articleViews-only Home sort has no
guaranteed tie-breaker between the two NEWS articles. This seed leaves that
production behavior intact; category membership still supplies three highlights.

Images are four visually inspected existing local uploads with exact SHA-256 and
dimension checks. No asset is downloaded, rewritten or added to Git. Body HTML
uses simple paragraphs/headings/emphasis accepted by the existing viewer
sanitizer. Every story explicitly identifies itself as an editorial sample.
Authored English content is intentionally not translated into UI locales.
