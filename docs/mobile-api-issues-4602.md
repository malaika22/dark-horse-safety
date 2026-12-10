# Dark Horse Safety — Mobile API

Resolution of the 24 Nov 2026 issues list.

Verified locally on 27 Nov 2026 against `http://localhost:3002` after `npm run db:seed`. The contract for every route is `docs/mobile-api.md`. Interactive schema: `http://localhost:3002/docs`.

The hosted Render database was not updated by this seed. Deploy this branch and run `db:seed` there before testing against `https://dark-horse-safety-21gr.onrender.com`. Until that happens, `tech@darkhorseops.com` still returns 401 on Render, and the lists there stay empty.

## Test account

Use this login. The seed creates it and attaches every record below to it.

| | |
|---|---|
| Email | `sabih.sk1@gmail.com` |
| Password | `Password123!` |
| Employee | `EMP-4602` · Sabih SK |
| Role | Field technician, mobile access on |
| Truck | `TRK-42` |
| Crew | Permian North Crew |
| Supervisor | J. Martinez · `(701) 555-0142` |
| Emergency contact | Site desk · `(432) 555-0190` |
| Home | 410 W Texas Ave, Midland, TX 79701 · lat `31.8973`, lng `-102.0779` |

A second technician, `tech@darkhorseops.com` / `Password123!` (employee `EMP-1042`, same truck), is also in the seed. Use Sabih’s account for the screens in this document.

Sign in with `POST /auth/login`:

```json
{ "email": "sabih.sk1@gmail.com", "password": "Password123!" }
```

Send `Authorization: Bearer <data.tokens.accessToken>` on every `/mobile/v1` call.

## What changed

| Issue | Result |
|---|---|
| `GET /mobile/v1/clock/geofence-check` returned 500 when params were missing | **400** `VALIDATION_ERROR`. `details` names `workOrderId`, `lat`, and `lng`. |
| `GET /mobile/v1/fleet/calibration` returned every truck | Scoped to the caller’s `assignedTruck`. No truck returns `items: []`. Inspections and repairs use the same rule. |
| `POST /mobile/v1/fleet/inspections` accepted only `photoUrls` | Accepts `photos`: an array of FileInput, alongside `photoUrls` for paths the server already stored. |
| Request bodies still had `signatureUrl`, `photoUrl`, `attachmentUrl` | Those fields are rejected. Every file is a FileInput. |
| `GET /mobile/v1/forms/submissions/{id}` returned `meta.signatureUrl` | Returns `meta.hasSignature` (boolean). No `/uploads` URL is returned. File-field values that were stored as a URL come back as `null`. |
| Form template returned `definition: {}` with no `fieldTypes` or `schemaVersion` | `definition.schemaVersion` is `1` and `definition.sections` is the field list. `fieldTypes` is on the same body. |
| Job detail had no site radius | `site.geofenceRadiusFeet` and `site.geofenceRadiusMeters`. Missing radius uses 500 feet. |
| `POST /mobile/v1/clock/sync` had no permanent-failure flag | Each failed result includes `permanent`. `true` for HTTP 400, 403, 404, 409, and 422 — drop the event. `false` for anything else — retry later. |
| Path mismatch on the form template | Both paths work. Canonical is `GET /mobile/v1/forms/{formId}/template`. `GET /mobile/v1/forms/templates/{id}` is the same handler. `{formId}` may be the form id or the form code. |

The mobile app does not call `POST /crm/uploads`.

### FileInput

```json
{ "fileName": "signature.png", "mimeType": "image/png", "contentBase64": "<raw base64 or a data URL>" }
```

`fileName` and `contentBase64` are required. `mimeType` is optional. About 5 MB at most.

| Screen | Endpoint | Field |
|---|---|---|
| CL-5 | `POST /mobile/v1/clock/gps-explanation` | `attachment` |
| CL-7 | `POST /mobile/v1/clock/pause` | `photo` |
| CO-2 | `POST /mobile/v1/jobs/{id}/closeout` | `signature` |
| FM-3 | `PUT /mobile/v1/forms/{formId}/draft` | `signature` |
| FM-4 | `POST /mobile/v1/forms/{formId}/submissions` | `signature` |
| SC-1 | `POST /mobile/v1/additional-form-requests` | `photo` |
| SC-4 | `POST /mobile/v1/additional-form-requests/{id}/respond` | `attachment` |
| TS-6 | `POST /mobile/v1/time-edit-requests/{id}/respond` | `attachment` |
| TO-4 | `POST /mobile/v1/time-off` | `signature` |
| FL-9 | `POST /mobile/v1/fleet/inspections` | `photos` (array) |

`PHOTO`, `SIGNATURE`, and `DRAWING` fields inside a form `values` object take the same FileInput shape.

## Seeded data

Dates below are what the local seed produced on 27 Nov 2026. The seed uses “today”, so a later run shifts the calendar dates by the same offsets. Codes do not change.

`GET /mobile/v1/jobs?tab=COMPLETED` is accepted jobs that already have a closeout review. The card `status` stays `ACCEPTED`. There is no assignment status named `COMPLETED`.

### Jobs — JB-1, JB-2

| Tab | Work order | When | What to look at |
|---|---|---|---|
| `ASSIGNED` | `WO-46005951` Pump down – Spraberry Pad 7 | Tomorrow, status `POSTED` | `respondBy` is that date, in the future |
| `ACCEPTED` | `WO-46005950` Wireline logging – Wolfcamp 12-4H | Today | Closeout that cannot be submitted |
| `COMPLETED` | `WO-46005952` Perforating – Avalon 9H | Yesterday | Closeout that can be submitted |
| `COMPLETED` | `WO-46005953` H2S site prep – Delaware | Two days ago | Returned sales ticket and the form correction |

On `GET /mobile/v1/jobs/{assignmentId}` for the posted job, the verified body includes:

- `notes`: `H2S monitor required. Gate code 4412.`
- `h2sRequired`: `true`
- `supervisor.name`: `Jose Martinez`
- `supervisor.phone`: `(701) 555-0142`
- `site.lat` / `site.lng`: `31.8457` / `-102.3676` (Odessa Yard)
- `site.geofenceRadiusFeet`: `1000`
- `site.geofenceRadiusMeters`: `305`
- `site.accessNotes`, `site.musterPoint`, `site.siteContact` populated
- `distanceFromHomeMeters`: `27952`
- `respondBy`: the scheduled date

`GET /mobile/v1/me` `supervisor` is the short name `J. Martinez` with the same phone. Job detail uses the full first and last name.

### Closeout — CO-1, CO-3

`WO-46005950` (today’s accepted job):

```json
{
  "status": "NOT_SUBMITTED",
  "salesTicket": null,
  "formsMissing": ["JSA"],
  "flaggedItems": [
    { "code": "FORM_MISSING", "message": "JSA not submitted" },
    { "code": "SALES_TICKET_MISSING", "message": "Sales ticket not created" }
  ],
  "canSubmit": false
}
```

`hoursWorked` on this job counts every current-week time entry coded to `WO-46005950`, so it is larger than a single shift.

`WO-46005952` (yesterday):

- `canSubmit`: `true`
- `formsMissing`: `[]`
- `hoursWorked`: `8`
- `salesTicket.code`: `ST-M-4602-OK`
- `status`: `ACCEPTED` (closeout status `GET .../closeout/status` maps this to `APPROVED`)

A customer rule applies only when its job type or “applies to” is “all”, or that text appears in the work order category, title, or customer name. That is why today’s job reports `JSA` and not every form on the customer.

### Timesheet — TS-2, TS-3, TS-5, GF-1

`GET /mobile/v1/timesheet` defaults to the current week (23–29 Nov 2026 on the verification date).

| Totals | Hours |
|---|---|
| `regularHours` | 16.5 |
| `overtimeHours` | 8.5 |
| `nonBillableHours` | 25.5 |
| `totalHours` | 50.5 |

Each item has `clockIn`, `clockOut`, `hours`, `category`, `workOrderCode`, and `customerName`.

| Row | What it is for |
|---|---|
| Monday 23 Nov | `locked: true` |
| Friday 27 Nov | `editRequestStatus: "PENDING"` — the same row is on `GET /mobile/v1/time-edit-requests` |
| Thursday 26 Nov | `gpsFlagged: true` — matching `OUTSIDE_GEOFENCE` flag on `GET /mobile/v1/gps-flags` |

### Pay cycles — TS-1

`GET /mobile/v1/pay-cycles` includes:

| Code | Range | Status |
|---|---|---|
| `2026-24` | 23 Nov 2026 – 6 Dec 2026 | `OPEN` (covers today) |
| `2026-23` | 9 Nov 2026 – 22 Nov 2026 | `CLOSED` |

Each item has `label`, `code`, `startDate`, `endDate`, and `status`.

### Forms — FM-1, FM-2, FM-5, FM-6

| Form | Code | Required on today’s job |
|---|---|---|
| Job Safety Analysis | `SF-MOBILE-JSA` | `true` |
| Permit to Work | `SF-MOBILE-PERMIT` | `true` when you pass today’s `workOrderId` |
| Behavior Based Safety | `SF-MOBILE-BBS` | `false` (OPTIONAL tab) |

Call template with the form id or the code:

- `GET /mobile/v1/forms/SF-MOBILE-JSA/template`
- `GET /mobile/v1/forms/templates/SF-MOBILE-JSA`

Both return `definition.schemaVersion: 1`, three sections, and `fieldTypes` (19 types). The JSA sections are Job details, Hazards, and Sign-off.

| Record | Code | Use |
|---|---|---|
| Permit draft | `SFS-M-4602-DRAFT` | `GET /mobile/v1/forms?tab=DRAFT`, then `PUT /mobile/v1/forms/{formId}/draft` |
| Submitted JSA | `SFS-M-4602` | `GET /mobile/v1/forms/submissions/{id}` — `meta.hasSignature` is present, `signatureUrl` is not |
| Correction | `FCR-M-4602` | `GET /mobile/v1/forms/corrections`. Reason: technician signature was not captured. Instruction: re-sign the JSA and resubmit. |

### Notifications — NT-1, NT-2

`GET /mobile/v1/notifications` includes:

| Type | Points at | Flags |
|---|---|---|
| `NEW_JOB_ASSIGNED` | The `POSTED` assignment for `WO-46005951` | `requiresAction: true`, `resolved: false`, `read: false`, `actionLabel: "Respond"` |
| `CLOSEOUT_NEEDS_REVIEW` | The returned job | Action required |
| `SALES_TICKET_NEEDS_CORRECTION` | Ticket on `WO-46005953` (`ST-M-4602`, status `RETURNED`) | `actionLabel: "Correct"` |

`GET /mobile/v1/notifications/unread-count` returns `unreadCount` and `actionRequiredCount`. On the verification run those were 14 and 8, because the seed also writes the other job notifications.

### Profile and home — PR-1, PR-6, HM-1

`GET /mobile/v1/me`

- `crew`: Permian North Crew
- `assignedTruck`: `TRK-42`
- `emergencyContact.name` / `phone`: Site desk / `(432) 555-0190`
- `supervisor.name` / `phone`: J. Martinez / `(701) 555-0142`
- `homeLocation` set (address, lat, lng, `setAt`)

`GET /mobile/v1/me/equipment`

- `ppeIssued`: HARD HAT, FR COVERALLS, STEEL TOES
- `assignedEquipment`: 4-GAS MONITOR, H2S MONITOR

`GET /mobile/v1/home` has `nextJob` set to today’s accepted assignment (`WO-46005950`) and `clock.status` `CLOCKED_OUT`. The technician name is still read from `GET /auth/me` or `GET /mobile/v1/me`. `/home` has no name field.

### Also seeded, so the other mobile lists are not empty

| Endpoint | Record |
|---|---|
| `GET /mobile/v1/fleet/calibration` | `CAL-M-1042` · 4-Gas Monitor · `parentTruck` `TRK-42` · `PASS` / `CURRENT`. `assignedTruck` is `TRK-42`. Total 1, not the whole fleet. |
| `GET /mobile/v1/fleet/inspections` | `INS-M-1042` · daily pass on the same asset |
| `GET /mobile/v1/fleet/repairs` | `REP-M-1042` · sensor drift · `OPEN` |
| `GET /mobile/v1/on-call` | Shift on 29 Nov 2026 · zone `NORTH` · `CONFIRMED` · role `PRIMARY` |
| `GET /mobile/v1/time-off` | PTO 11–12 Dec 2026 · `PENDING` · reason `Family event` |
| `GET /mobile/v1/me/certifications` | H2S Awareness (`VALID`, expires 1 Jun 2027) and First Aid / CPR (`EXPIRING`, expires 17 Dec 2026) |
| `GET /mobile/v1/additional-form-requests` | `AFR-M-4602` · Hot Work Permit · `HIGH` · `NEEDS_INFO` |
