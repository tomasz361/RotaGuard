# RotaGuard

Safe-staffing rotas and inspection evidence for UK care homes (CQC in England, Care Inspectorate in Scotland).

This is a new implementation of the 14-module specification. It contains no code from any earlier RotaGuard repository.

## Run the demo

Needs Node.js 22 or later. No database server, accounts or keys are required.

```
npm install
npm run demo
```

Open http://localhost:3000 and sign in with `demo@rotaguard.example` / `SafeStaffing-Demo`. The clock-in PIN for every demo staff member is `4826`.

`npm run demo` deletes `./.data` and rebuilds the demo each time. To keep your changes, run `npx next start -H 127.0.0.1` instead. All demo homes and people are fictional.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Development server, on this computer only |
| `npm run build`, `npm run start` | Production build and server |
| `npm run db:migrate` | Applies new files in `db/migrations` |
| `npm test` | Rule, payroll, evidence and integration tests. Set `TEST_DATABASE_URL` to run the evidence tests on a real PostgreSQL server. **That database is wiped.** |
| `npx tsx tests/e2e/product-shot.ts` | Retakes the picture on the public page. Needs a running, freshly seeded demo |
| `npm run test:e2e` | Drives all 14 modules in a browser. Needs a running, freshly seeded demo |

## How it fits together

- `src/domain`: the rules. Pure functions with no database, clock or network access. `engine.ts` holds every staffing, rest, hours and credential check; `acuity.ts` and `payroll.ts` hold the other calculations.
- `src/server`: database access, publishing, sign-off, audit pack and integrations. `actions.ts` lists every change a user can make, with its validation and permission check.
- `src/app`, `src/components`: screens (Next.js App Router).
- `db/migrations`: `002_evidence.sql` holds the evidence tables and `003_reviews.sql` the records of extra hours. Database triggers refuse any update or delete on them.

Claude is called from one file, `src/server/summary.ts`, and only to word the audit pack summary.

See [docs/HANDOVER.md](docs/HANDOVER.md) for deployment and operations, and [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) for each milestone's acceptance criteria.
