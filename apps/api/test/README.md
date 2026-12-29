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
- every `RESEND_*`, `SMTP_*` and `R2_*` setting is empty. If your `.env` has one, pass it empty, e.g. `RESEND_API_KEY= `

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

## Write routes

`__snapshots__/write-routes.spec.ts.snap` lists every POST, PUT, PATCH and DELETE route with its guards. When a route or guard
changes, check the new line, then run `npx jest write-routes -u` and commit the file. It shows guards only, not role checks inside a service.

`history.spec.ts` lists the write routes that must leave a history event (`EVENT_ROUTES`) and calls each one.
