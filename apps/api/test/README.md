# API test bench

`npm test -w @dark-horse-safety/api` runs everything that needs no database, including `src/**/*.spec.ts`.
Database tests are skipped, and the run says so on its first line.

## With the local scratch database

From `apps/api`, with Postgres running and a migrated `dhs_reset_test` on this machine:

```bash
export DATABASE_URL=$(grep '^DATABASE_URL' .env | cut -d'"' -f2 | sed 's#/dark_horse_safety?#/dhs_reset_test?#')
export DIRECT_URL=$DATABASE_URL
QA_DB=1 LOAD_HANDOFF=false npx jest
```

The run stops before the first write unless (`test-env.ts`):

- `DATABASE_URL` and `DIRECT_URL` are on this machine and name `dhs_reset_test`, `ci` or `ci_*`, and the database gives such a name itself
- `LOAD_HANDOFF` is `false`
- every `RESEND_*`, `SMTP_*`, `R2_*` and `FIREBASE_*` setting is empty. If your `.env` has one, pass it empty, e.g. `RESEND_API_KEY= `

Settings missing from the shell are read from `.env`, as the API does. `JWT_SECRET` must be set in one of the two.

Each run creates or resets the test users (`qa-…@qa.invalid`) and the technicians' employees (`QA-TECH-ONE`, `QA-TECH-TWO`),
and writes new random passwords to `test/.qa-passwords.json`, which git ignores. The rows stay in the database.

## Writing a test

| Need | Use |
|---|---|
| Database | `describeWithDatabase(…)`, `createDatabaseTestApp()`, `signInAs(app, 'SUPERVISOR')` |
| App only | `useNoDatabase()`, then `createTestApp()` |

The test app shares `src/common/app-setup.ts` with `main.ts`. It leaves out the services' start-up steps and cron jobs, because
those change rows the tests did not make. Some reads write too: payroll and pay cycle pages add missing pay cycles.

## QA records

`seed-qa.ts` makes a small fixed set of records named `QA-…`: a customer with a contact, a site, prices and two required
forms, two employees (expired certificate, approved time off), two trucks and an asset in each state. It is checked by the
same guard as the tests. The two forms are active, so a phone signed in to that database lists them.

In a test, call `seedQa(tx)` inside a transaction that is rolled back, so other test files never see the rows. By hand:

```bash
LOAD_HANDOFF=false npx ts-node test/seed-qa.ts            # make them, or put them back as they should be
LOAD_HANDOFF=false npx ts-node test/seed-qa.ts --remove   # delete exactly these rows
```

Removal deletes nothing, and says why, while a row made by something else still uses a QA record. Making them by
hand also resets the test users' passwords, as a test run does.

## History fingerprint

`scripts/history-fingerprint.cjs` proves that the client's imported rows did not change: take one before the work, compare
after it. It only reads and prints names, counts and hashes. `history-fingerprint.config.cjs` says, per table, which rows are the
client's and which columns count. A new table, dataset or column is reported until it is listed there.

```bash
node scripts/history-fingerprint.cjs --out ~/before.json
node scripts/history-fingerprint.cjs --compare ~/before.json   # exits with 1 when something differs
```

For the live database, only the owner runs it: the steps are at the top of the script.

## Write routes

`__snapshots__/write-routes.spec.ts.snap` lists every POST, PUT, PATCH and DELETE route with its guards. When a route or guard
changes, check the new line, then run `npx jest write-routes -u` and commit the file. It shows guards only, not role checks inside a service.

`history.spec.ts` lists the write routes that must leave a history event (`EVENT_ROUTES`) and calls each one. The routes of an
employee's login are checked in `employee-access.spec.ts`, those of Settings → Users in `src/settings/logins.spec.ts`.
