# Acceptance criteria and how each is checked

"Unit" means `npm test`; "Browser" means `npm run test:e2e`.

This is a new build made without access to the existing repository. Two things therefore apply to every milestone: it is not live at rotaguard.io, and the services that need keys (Stripe, Resend, R2, Claude) have been tested with stand-ins only.

| Milestone | Criterion | Status | Checked by |
|---|---|---|---|
| 1 | Written audit of the existing code, delivered first | **Not done.** Needs access to the existing repository | |
| 1 | Snapshot schema migrates cleanly on PostgreSQL | Met on PostgreSQL. Neon itself not yet tried | Unit, with `TEST_DATABASE_URL` |
| 1 | Profiles and shift patterns save and reload | Met | Browser, module 1 |
| 1 | Backend logic only, no LLM calls | Met | `src/domain` has no network access |
| 2 | Staff create, edit, delete across units and roles | Met. Staff on signed records can't be deleted | Browser, module 2 |
| 2 | Certificate upload and link | Met with local and database storage. R2 needs its keys | Browser, module 2 |
| 2 | Training, supervision, documents and leave can be corrected, removed or approved | Met | Browser, modules 2 and 3 |
| 2 | Expiry dates and opt-out persist and query correctly | Met | Browser, module 2; Unit |
| 3 | Publishing writes frozen snapshot rows | Met | Unit, "freezes staff records" |
| 3 | Removing a nurse or medication-competent senior triggers a server warning | Met | Unit, "safe staffing and skill mix" |
| 4 | Every blocker trips the expected state | Met | Unit, "working time" and "credentials" |
| 4 | Overrides need a code, note and timestamp | Met, in the form, server and database | Unit, "overrides"; Browser, module 7 |
| 4 | 12-week variance matches snapshots and actuals | Met | Unit, compared with an independent sum |
| 5 | Dashboard shows live data | Met. A week with no rota shows red, and DBS/PVG renewals are included | Unit; Browser, module 9 |
| 5 | Audit pack reads frozen records only, in about 10 seconds | Met. About 2 seconds for 12 weeks in the demo | Unit, "audit pack"; Browser, module 10 |
| 5 | Claude writes prose only | Met against a stand-in API. Needs one run with a real key | Unit, "Claude summary" |
| 6 | Acuity changes recalculate staffing requirements | Met | Unit; Browser, module 12 |
| 6 | PIN clock-in writes clean, de-duplicated records | Met | Unit, "clock-in"; Browser, module 13 |
| 6 | Clock-ins that don't match the rota, and missed clock-outs, are listed for a manager to decide | Met | Unit, `reviews.test.ts`; Browser, module 8 |
| 7 | CSVs match Sage 50, BrightPay and Xero layouts | Built from published descriptions. A trial import in each product is still needed | Unit, "exports" |
| All | Work pushed to a shared repository | Met. This repository | |
| 7 | Live at rotaguard.io | **Not done.** Needs hosting, Neon and domain access | |
| 7 | Environment and migration documents | Met | `docs/HANDOVER.md` |
