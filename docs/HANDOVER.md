# Handover

## Deploying to Vercel

1. In Vercel, import the GitHub repository. `vercel.json` sets the build command, the London region and the daily job.
2. Under Storage, add a Neon database in London to the project. This sets `DATABASE_URL`. Give previews their own Neon branch, never the live database.
3. Under Settings, Environment Variables, add `CRON_SECRET` (a long random value). For a demo site, also add `SEED_DEMO` = `1`. It only ever fills an empty database.
4. Redeploy. A production build applies new migrations first and stops if `DATABASE_URL` is missing. Preview builds don't touch the database.
5. Add the Stripe, Resend, R2 and Claude keys from `.env.example` when they are available, and `APP_URL` once a custom domain is connected.

Uploads are limited to 4 MB on Vercel. Without R2 keys, certificates are stored in the database. Files uploaded that way don't move to R2 when the keys are added later, so set up R2 before real use. Vercel's free Hobby plan is for non-commercial use only; a live product needs Pro.

A site with demo data uses the sign-in published in the README, so never put real staff records in it.

## Deploying to Render and Neon

1. Create a Neon database and copy its connection string.
2. In Render, create a Blueprint from `render.yaml` and fill in the values it asks for. `.env.example` explains each one.
3. Each deploy runs `npm run db:migrate` before the new version goes live. Each migration file runs in one transaction, so a failure leaves the database as it was.
4. In Stripe, create two monthly GBP prices (259 flat, 230 per unit) and a webhook to `/api/stripe/webhook` for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.updated` and `customer.subscription.deleted`.
5. In Resend, verify the domain used in `EMAIL_FROM`. In Cloudflare, keep the R2 bucket private: the app creates links that last one minute.

If this replaces an existing RotaGuard database, start with a new Neon database or branch. The schema was designed from the specification, so moving existing customers needs a data migration written against the old schema.

## Public pages

The look follows the current rotaguard.io: warm paper, terracotta, Inter, a light and dark theme. The wording follows the project brief. Points to settle before this replaces the live site:

- **Trial length.** The brief says 30 days; the live site says 60. This build uses 30, set once as `TRIAL_DAYS` in `src/domain/plans.ts`. Prices are there too.
- **Legal pages.** The live site has privacy, data processing, GDPR and terms pages. They are not reproduced here. Add the approved text and link it from `src/components/site.tsx` and the sign-up form.
- **Checkout.** The live site takes a card at registration. Here the pilot needs no card, and the owner subscribes from the Account page.
- `/register` redirects to `/signup`, so existing links keep working.
- After changing the rota board, retake the landing-page picture with `tests/e2e/product-shot.ts` against a fresh demo.

## Smoke test after the first deploy

| Check | Expected |
|---|---|
| `GET /api/health` | `{"ok":true}` |
| Sign up, then subscribe with a Stripe test card | Account page shows "Active" |
| Resend the same Stripe event | No change |
| Invite a colleague | Email arrives and its link works once |
| Upload and open a certificate | File opens from an `r2.cloudflarestorage.com` address |
| Create an audit pack | Summary says "Wording by Claude" |
| `GET` or `POST /api/cron/daily` with the bearer secret, twice | Second run sends nothing new |

## How evidence is protected

- Publishing copies shifts, credentials, training, supervision dates, coverage and warnings into snapshot tables in one transaction, with a SHA-256 hash. Each audit pack recalculates that hash.
- Publishing again creates a new version. Earlier versions remain.
- An override is tied to the exact facts of a warning. If the shift, times or expiry date change, the warning comes back.
- Sign-off corrections are added as new revisions.
- Hours worked outside the rota are signed separately. Cancelling them adds a cancellation record; the original stays.
- Shifts on a published rota are locked once they start.
- Triggers stop the application from changing evidence. Someone with database owner access could still remove the triggers, so restrict that access.

## Rules worth knowing

| Rule | Behaviour |
|---|---|
| 48-hour average | Over 17 weeks, or since the person started, or since the home began using RotaGuard. Approved leave shortens the period. Red without an opt-out. |
| One week over 48 hours | Amber, because the legal limit is an average |
| Under 11 hours' rest | Red. It can be overridden with a note on compensatory rest |
| Expired or missing NMC PIN, double booking, outside employment dates | Red, and can't be overridden before the shift starts |
| SSSC not yet recorded | Amber for the first six months of employment, then red |
| DBS/PVG age | Measured against the home's own renewal policy; there is no legal expiry date |
| Clock-in that doesn't match the rota, or has no clock-out | Listed under Planned vs actual. A manager links it to a shift, signs it as extra hours or dismisses it, with a note |
| Extra hours outside the rota | Count towards the 17-week average, weekly variance, payroll and the audit pack |
| Closing a pay period | Refused while a clock-in in that period is still unexplained |
| Leave | A pending request has no effect until it is approved |
| Medication-competent senior | A senior carer with current medication training. A nurse does not count towards this number |

## To confirm with the home or a specialist

- **Acuity minutes.** The starting figures are examples. No regulator publishes a ratio.
- **Training refresher periods, and which courses block publishing.** Editable in Home settings.
- **Legal references and rule settings.** Have a care compliance adviser review them before launch.
- **Data protection.** Staff records and health-related absence are personal data. The provider needs a DPIA, a retention policy and processor agreements. The NHS DSPT assessment is the company's to complete; the site makes no claim about it.

## Payroll files

| File | Basis |
|---|---|
| Sage 50 | `Employee Reference, Payment Reference, Hours, Rate`, the columns described for the "Employee Payments (Hours and Rates)" import. Pay elements must be variable payment types with matching references. |
| BrightPay | Fields from its hourly payments import guide. Use "Match Header Row", check the mapping, then save it. |
| Xero | Xero Payroll UK appears to have no built-in timesheet import. The file has one line per employee, day and earnings rate, for use with a connector app. |

These were built from published descriptions and have not been imported into the products themselves.

## Known limits

- Payroll exports contain hours and rates only. Tax, statutory pay and holiday entitlement are left to the payroll software.
- Failed sign-ins lock per account. Add rate limiting by IP address at the edge before launch.
- The local database (PGlite) is for demos and one process only. Production must set `DATABASE_URL`.
