# Dark Horse Safety — Mobile API

Base URL (local): `http://localhost:3002`

All paths below are under `/mobile/v1`. Interactive schema: `http://localhost:3002/docs` (tags `mobile-*`).

This document is the contract the mobile app should code against. Every authenticated call is scoped to the signed-in employee. The app never passes an employee id.

---

## 1. Conventions

### Headers

| Header | When |
|---|---|
| `Content-Type: application/json` | Every request with a body |
| `Authorization: Bearer <accessToken>` | Every route except the four public auth routes in section 2 |

There is no refresh-token cookie. The access token is a JWT. Default lifetime is **7 days**. `expiresAt` is an ISO timestamp. Call `POST /auth/refresh` with the current token before it expires to get a new one.

### Success envelope

Every success body is:

```json
{ "data": { } }
```

### Error envelope

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": { "fieldName": "Human readable message" }
  }
}
```

`details` is omitted when there is nothing field-specific. Unknown JSON fields are rejected (`400`).

| HTTP | `error.code` | Meaning for the app |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Fix the field in `details` and resubmit |
| 400 | `INVALID_CODE` | OTP wrong or expired |
| 400 | `INVALID_TOKEN` | Password-reset token expired. Start OTP again |
| 400 | `INVALID_STATE` | Action does not match the current record state |
| 401 | `UNAUTHORIZED` | Missing/expired token, or current password is wrong |
| 401 | `FORBIDDEN` | Account is invited, disabled, or has no password yet |
| 403 | `EMPLOYEE_NOT_LINKED` | User has no employee record. Do not retry |
| 403 | `MOBILE_ACCESS_DISABLED` | HR turned mobile access off |
| 404 | `NOT_FOUND` | Id is unknown or belongs to another employee |
| 409 | `CONFLICT`, `ALREADY_CLOCKED_IN`, `NOT_CLOCKED_IN`, `ALREADY_PAUSED`, `NOT_PAUSED`, `ALREADY_EXISTS`, `HOME_LOCATION_EXISTS`, `EDIT_ALREADY_PENDING`, `INVALID_STATE`, `INVALID_MOVE`, `JOB_ON_HOLD`, `FORMS_MISSING_BEFORE_WORK` (only when the office turned this on; `details.formsMissingBeforeWork` lists the forms), `CLIENT_RECORD` (imported from the client, read-only) | Show the `message`. Do not blindly retry |
| 422 | `CLOSEOUT_INCOMPLETE` | `details.items` lists blockers |
| 422 | `INSUFFICIENT_BALANCE` | Time-off request exceeds the balance |
| 423 | `ENTRY_LOCKED` | Pay period is closed. Time cannot be edited |
| 429 | `RATE_LIMITED` | OTP cooldown (90s) or 5 bad codes. Request a new code |
| 500 | `INTERNAL_ERROR` | Retry later |
| 502 | `ADDRESS_LOOKUP_FAILED` | The map provider did not answer. Let the user retry or type the address |
| 503 | `ADDRESS_LOOKUP_NOT_CONFIGURED` | The server has no map key yet. Let the user type the address |

### Idempotency

Writes that accept `clientRequestId` (string, max 100) store the **successful** response. Sending the same id again returns that same body and does not run the action twice. Generate one id per user action (UUID). A failed request is not stored, so the same id can be retried after an error.

### Pagination

`page` starts at 1. `pageSize` defaults to 25 and maxes at 100. List responses include `page`, `pageSize`, and `total`.

### Dates and times

| Shape | Example | Use |
|---|---|---|
| Calendar date | `"2026-11-07"` | `workDate`, `startDate`, `endDate`, home `date` |
| Clock time | `"07:05"` | `clockIn` / `clockOut`. 24-hour `HH:mm` in **Texas time**, `America/Chicago`, whatever the phone or server is set to. Not UTC |
| Instant | `"2026-11-07T14:22:00.000Z"` | `createdAt`, `expiresAt`, `capturedAt`, `clockInAt` / `clockOutAt`, on-call `startsAt` / `endsAt`, pause start/end |

Send `capturedAt` as ISO-8601 when replaying an action that happened offline. If you omit it, the server uses “now”.

Use the instants for math and for showing a time in the phone’s own zone. A `clockIn` / `clockOut` is only for showing the yard’s clock; every body that has one also has `timeZone: "America/Chicago"` and the matching instants. When the office corrects a time, both change. `workDate` is the Texas calendar day of the clock-in.

### Files

The mobile app sends files inline. It does not call `POST /crm/uploads` and it does not send a public URL.

```json
{ "fileName": "signature.png", "mimeType": "image/png", "contentBase64": "<raw base64 or a data URL>" }
```

`fileName` and `contentBase64` are required. `mimeType` is optional. The payload is about 5 MB at most. Request fields named `signatureUrl`, `photoUrl`, and `attachmentUrl` are not accepted.

### Password rules

7–128 characters, at least one letter and one number. Special characters are allowed.

### Login identifier

Email or phone. Email is lowercased. Phone is stored as digits only (`+1 (555) 010-1234` and `15550101234` match). OTP is emailed. The request endpoint always returns `sent: true` even when the account does not exist.

---

## 2. Auth

Public. No bearer token.

### `POST /auth/otp/request` — send a 5-digit code

```json
{ "identifier": "tech@example.com", "purpose": "LOGIN" }
```

`purpose`: `LOGIN` | `RESET_PASSWORD`.

```json
{
  "data": {
    "sent": true,
    "codeLength": 5,
    "expiresInSeconds": 600,
    "resendAfterSeconds": 90
  }
}
```

Code expires in 10 minutes. A second request inside 90 seconds returns `429 RATE_LIMITED`.

### `POST /auth/otp/resend`

Same body and response as request. Same 90-second cooldown.

### `POST /auth/otp/verify`

```json
{ "identifier": "tech@example.com", "purpose": "LOGIN", "code": "04821" }
```

`code` is exactly 5 characters. Five wrong attempts returns `429`.

**`purpose: "LOGIN"`** returns a session:

```json
{
  "data": {
    "accessToken": "<jwt>",
    "expiresAt": "2026-11-14T16:00:00.000Z",
    "user": {
      "id": "uuid",
      "email": "tech@example.com",
      "phone": "15550101234",
      "role": "technician",
      "status": "active",
      "displayName": "Ada Lovelace",
      "firstName": "Ada",
      "lastName": "Lovelace"
    }
  }
}
```

`role` is lowercase: `admin` | `supervisor` | `technician` | `operator`. `status` is lowercase: `active` | `invited` | `locked` | `disabled` | `pending_password`. Login is rejected unless the account can sign in (`401 FORBIDDEN` for invited, disabled, or pending password).

**Temporary password.** A login made by the office starts as `pending_password`. Until the person has signed in once on the web page and chosen their own password, no sign-in gives a session: a code answers `401 FORBIDDEN`, and `POST /auth/login` with the temporary password answers `403 PASSWORD_CHANGE_REQUIRED` (`403 TEMPORARY_PASSWORD_EXPIRED` after 7 days). Show `error.message`: it tells the person what to do. `error.details.ticket` is for the web page only.

When the office turns a login off or resets it, every token from before is refused with `401`, also after the login works again: sign in anew.

**`purpose: "RESET_PASSWORD"`** does not return a session:

```json
{ "data": { "resetToken": "<hex>", "expiresInSeconds": 900 } }
```

Use `resetToken` within 15 minutes. It is single use.

### `POST /auth/contact-supervisor` — Account locked

New. The **Contact supervisor** button when `POST /auth/login` answers `423 ACCOUNT_LOCKED`. No token.

```json
{ "identifier": "tech@example.com" }
```

```json
{ "data": { "sent": true } }
```

The office gets a message "Account locked" on its Tech messages page. The answer is the same when the account does not exist, is not locked, or already has an open message, so word the confirmation as "If your account is locked, the office has been asked to help". The lock lasts 30 minutes unless the server is set otherwise: show `error.lockDurationMinutes` or `error.lockedUntil` from the login answer.

### `POST /auth/reset-password`

```json
{ "resetToken": "<hex from verify>", "newPassword": "Newpass1" }
```

```json
{ "data": { "reset": true } }
```

The user must log in again with OTP. This does not return a token.

### `POST /auth/refresh` — bearer required

No body. Returns the same session shape as login verify. Rejected if the account is no longer active.

### `POST /auth/logout` — bearer required

```json
{ "deviceId": "optional-install-id" }
```

`deviceId` is optional. When present, that device’s push registration is deleted and the office sees the phone as signed out.

```json
{ "data": { "loggedOut": true } }
```

The JWT itself is not revoked. Delete it on the device.

---

## 3. Profile, home, devices, on-call

Bearer required. These routes also require a linked employee with mobile access enabled.

### `GET /me`

```json
{
  "data": {
    "id": "user-uuid",
    "employeeId": "employee-uuid",
    "employeeCode": "E-1042",
    "status": "ACTIVE",
    "name": "Ada Lovelace",
    "firstName": "Ada",
    "lastName": "Lovelace",
    "roleTitle": "Technician",
    "email": "tech@example.com",
    "phone": "15550101234",
    "crew": "Crew A",
    "assignedTruck": "Truck 12",
    "emergencyContact": { "name": "Sam", "phone": "15550109999" },
    "supervisor": { "id": "uuid", "name": "Grace Hopper", "phone": "15550108888" },
    "homeLocation": { "address": "1 Main St", "lat": 32.78, "lng": -96.8, "setAt": "2026-11-01T12:00:00.000Z", "verified": true },
    "settings": { "defaultTimeCategory": "REGULAR", "defaultNonBillableReason": null, "notificationsEnabled": true, "autoSync": true, "syncEveryMinutes": 15 }
  }
}
```

`homeLocation` and `supervisor` are `null` when unset. `homeLocation.lat` and `lng` are both `null` when the address was typed by hand. `defaultTimeCategory`: `REGULAR` | `ON_JOB_TRAINING` | `NON_BILLABLE`.

`status` (new) is the badge next to the name: `ACTIVE` | `NEED_REVIEW` | `OFFLINE`. `homeLocation.verified` (new) is `true` when the office approved this address; the first address, set on the phone, is `false`. There is no photo of the person: show the initials.

### `PATCH /me`

All fields optional. At least send the ones that changed.

```json
{
  "phone": "15550101234",
  "emergencyContactName": "Sam",
  "emergencyContactPhone": "15550109999"
}
```

Returns the full `GET /me` body. `409 CONFLICT` if the phone belongs to another user.

### `PUT /me/home-location` — first time only

```json
{ "address": "1 Main St, Dallas, TX", "lat": 32.78, "lng": -96.8 }
```

`address` required, max 300. `lat` −90..90 and `lng` −180..180: send both, or leave both out when the address was typed by hand ("Can't find address?"). One without the other is `400`. Without a pin the clock-in from home and the distance to a job cannot be checked against the home, so send a pin whenever there is one.

```json
{ "data": { "homeLocation": { "address": "1 Main St, Dallas, TX", "lat": 32.78, "lng": -96.8 }, "status": "ACTIVE" } }
```

`409 HOME_LOCATION_EXISTS` if a home location is already saved. Use the change-request route instead.

### `POST /me/home-location/change-requests`

Same body as set-home, plus optional `reason` (max 500). Does **not** change the active home location. HR approves it.

```json
{ "data": { "id": "uuid", "status": "PENDING_REVIEW" } }
```

### `GET /me/home-location/change-requests`

The last 20, newest first. `status`: `PENDING_REVIEW` | `APPROVED` | `REJECTED`. Approved, the address is the home location from then on (`GET /me` shows it).

```json
{
  "data": {
    "items": [
      {
        "id": "uuid", "status": "REJECTED", "createdAt": "2026-11-07T14:22:00.000Z",
        "reviewer": "G. HOPPER", "decidedAt": "2026-11-07T15:00:00.000Z", "decisionNote": "Send the full street name",
        "address": "9 Oak Ave, Midland, TX", "lat": 32.0, "lng": -102.1, "reason": "Moved"
      }
    ]
  }
}
```

`decisionNote` (new) is what the office wrote with its decision: always there when `REJECTED`, `null` when nothing was written.

### `POST /me/change-password`

```json
{ "currentPassword": "Oldpass1", "newPassword": "Newpass1" }
```

```json
{ "data": { "changed": true } }
```

`401 UNAUTHORIZED` when the current password is wrong. `newPassword` follows the password rules.

### `GET /me/certifications`

```json
{
  "data": {
    "items": [
      { "id": "uuid", "label": "H2S", "issuingBody": "SafeLand", "expiresOn": "2027-01-15", "status": "VALID" }
    ]
  }
}
```

`status`: `VALID` | `EXPIRING` | `EXPIRED`. `expiresOn` is `null` when the cert has no expiry (treated as `VALID`).

### `GET /me/equipment`

```json
{
  "data": {
    "assignedTruck": "Truck 12",
    "ppeIssued": ["Hard hat", "FR coveralls"],
    "assignedEquipment": ["4-gas monitor"]
  }
}
```

### `PATCH /me/settings`

```json
{ "defaultTimeCategory": "NON_BILLABLE", "defaultNonBillableReason": "Safety training", "notificationsEnabled": true, "autoSync": true, "syncEveryMinutes": 15 }
```

All optional: send only what changed. Returns the saved settings object only:

```json
{ "data": { "defaultTimeCategory": "NON_BILLABLE", "defaultNonBillableReason": "Safety training", "notificationsEnabled": true, "autoSync": true, "syncEveryMinutes": 15 } }
```

| Field (new) | Meaning |
|---|---|
| `defaultNonBillableReason` | Max 500. Used at clock-in when the default category is `NON_BILLABLE` and no `nonBillableReason` is sent. An empty text removes it. Without one, such a clock-in is `400 VALIDATION_ERROR` |
| `autoSync` | The app sends its offline queue by itself. The app does the work; the server only keeps the choice |
| `syncEveryMinutes` | 5 to 1440 |

### `POST /me/location-access-requests`

Ask the supervisor to turn location permission guidance on. Idempotent.

```json
{ "note": "optional, max 500", "clientRequestId": "uuid" }
```

```json
{ "data": { "id": "uuid", "status": "SENT", "createdAt": "2026-11-07T14:22:00.000Z" } }
```

### `GET /me/location-access-requests`

The last 20, newest first. `status`: `SENT` | `APPROVED` | `DENIED`. An approval changes nothing on the phone: the technician still allows location in the phone's settings.

```json
{
  "data": {
    "items": [
      { "id": "uuid", "status": "DENIED", "createdAt": "2026-11-07T14:22:00.000Z", "reviewer": "G. HOPPER", "decidedAt": "2026-11-07T15:00:00.000Z", "note": "Location is off on my phone", "decisionNote": "Call us first" }
    ]
  }
}
```

`decisionNote` (new): as for the home location above.

### `POST /me/access-requests` and `GET /me/access-requests` (new)

"Request access" on the Permission denied screen: for a person whose app access is off, so every other route answers `403 MOBILE_ACCESS_DISABLED`. These two still work. No body. The office reads it under Technician messages and turns the access on (or not) on the employee record.

```json
{ "data": { "id": "uuid", "status": "SENT", "createdAt": "2026-11-07T14:22:00.000Z", "reviewer": null, "decidedAt": null, "decisionNote": null } }
```

`status`: `SENT` | `HANDLED`. A second `POST` returns the open request. `409 ACCESS_ALREADY_ON` when the access is on: load `GET /me` again. The `GET` lists the last 20 in `items`. `HANDLED` does not say that the access is on: `GET /me` does.

### `POST /supervisor/messages`

Idempotent.

```json
{
  "subject": "optional, max 150",
  "body": "required, max 1000",
  "workOrderId": "optional uuid",
  "clientRequestId": "uuid"
}
```

```json
{ "data": { "id": "uuid", "sentAt": "2026-11-07T14:22:00.000Z" } }
```

The office reads it under Technician messages, and its bell counts the open ones. `400` when `body` is empty or only spaces. `404` when `workOrderId` is not a job this technician is or was on (a declined or reassigned one is fine).

### `GET /supervisor/messages?page=1&pageSize=25`

New. What this technician sent, newest first, with the answers of the office: messages, calls for help (`POST /jobs/:id/request-help`) and on-call check-ins.

```json
{
  "data": {
    "items": [
      {
        "id": "uuid", "code": "ISS-000012", "kind": "JOB_HELP", "issueType": "SAFETY_ISSUE", "photoUrl": null, "subject": "WO-100", "body": "Gas alarm at the wellhead",
        "sentAt": "2026-11-07T14:22:00.000Z", "shiftId": null,
        "workOrderId": "uuid", "workOrderCode": "WO-100", "assignmentId": "uuid",
        "status": "DONE", "doneAt": "2026-11-07T14:40:00.000Z", "doneBy": "G. HOPPER", "doneNote": null,
        "replies": [{ "id": "uuid", "body": "Stop work. A second crew is on its way.", "by": "G. HOPPER", "sentAt": "2026-11-07T14:25:00.000Z" }]
      }
    ],
    "page": 1, "pageSize": 25, "total": 1
  }
}
```

- `kind`: `MESSAGE` | `JOB_HELP` | `ONCALL_CHECKIN`. `issueType`, `code` and `photoUrl` are set for `JOB_HELP` only.
- `status`: `OPEN` | `DONE` | `NO_ANSWER_NEEDED` (a check-in). An answer does not close a message, and the office can still answer one that is `DONE`: show every reply, oldest first.
- `doneNote`: what the office wrote when it marked the message as done, or `null`.
- `assignmentId` opens the job; `null` when there is no job, or the technician is no longer on it. `shiftId` is set for `ONCALL_CHECKIN` only.

### `POST /devices`

Register or update this install. `deviceId` is your stable install id, not the server id.

```json
{
  "deviceId": "install-uuid",
  "platform": "ios",
  "pushToken": "optional, max 500",
  "appVersion": "1.4.0",
  "locationPermission": "WHILE_USING",
  "pushEnabled": true
}
```

`platform`: `ios` | `android`. `locationPermission`: `ALWAYS` | `WHILE_USING` | `DENIED`.

```json
{ "data": { "deviceId": "install-uuid", "registered": true } }
```

Call this after login and whenever the push token or permission changes.

### `DELETE /devices/:deviceId`

```json
{ "data": { "removed": true } }
```

Always `removed: true`, including when the device was not registered.

### `GET /places/autocomplete?q=410 W Texas`

Address suggestions for the home address screen. Fewer than 3 characters returns no items. Wait for a pause in typing (about 300 ms) before each call.

```json
{ "data": { "items": [{ "title": "410 W Texas Ave", "description": "410 W Texas Ave, Midland, TX 79701, USA", "placeId": "…", "lat": 31.9973, "lng": -102.0779 }] } }
```

`title` (new) is the short name for the first line of a suggestion. It can be `null`: show `description` alone.

### `GET /geocode/reverse?lat=31.9973&lng=-102.0779`

```json
{ "data": { "address": "410 W Texas Ave, Midland, TX 79701, USA", "lat": 31.9973, "lng": -102.0779 } }
```

`address` is `null` when nothing is at that point. Both routes answer `503 ADDRESS_LOOKUP_NOT_CONFIGURED` until the server has a map key, and `502 ADDRESS_LOOKUP_FAILED` when the provider does not answer.

### `GET /home?date=2026-11-07`

`date` is optional. Omit it for today. Invalid date → `400`.

```json
{
  "data": {
    "date": "2026-11-07",
    "timeZone": "America/Chicago",
    "mode": "WORKING",
    "blockedReason": null,
    "clock": {
      "status": "CLOCKED_IN",
      "timeEntryId": "uuid-or-null",
      "clockIn": "07:05",
      "clockInAt": "2026-11-07T13:05:00.000Z",
      "workOrderCode": "WO-100",
      "lastClockOutAt": "2026-11-06T21:45:00.000Z"
    },
    "attentionCount": 1,
    "unreadNotifications": 3,
    "pendingEditsCount": 0,
    "unsyncedCount": 0,
    "nextJob": {
      "assignmentId": "uuid",
      "workOrderId": "uuid",
      "workOrderCode": "WO-100",
      "customer": "Acme",
      "location": "Well 4",
      "startTime": "08:00",
      "endTime": "16:00",
      "status": "ACCEPTED"
    },
    "schedule": [],
    "onCall": {
      "id": "uuid", "zone": "NORTH", "status": "CONFIRMED", "role": "PRIMARY",
      "startTime": "08:30", "endTime": "20:00", "startsAt": "2026-11-07T14:30:00.000Z", "endsAt": "2026-11-08T02:00:00.000Z",
      "timeZone": "America/Chicago", "responseMinutes": 15
    }
  }
}
```

`mode`: `WORKING` (open time entry) | `ON_CALL` (primary today) | `STANDBY` (backup today) | `OFF_DUTY`.

`clock.status`: `CLOCKED_IN` | `PAUSED` | `CLOCKED_OUT`. When clocked out, `clockIn` and `workOrderCode` are null. `lastClockOutAt` is the end of the latest finished shift, or `null` before the first one; it is also set while a new shift is running.

`nextJob` is the first item of `schedule`, or `null` when the technician has no posted or accepted job **on that day**. A job on a later day is not shown here; use `GET /jobs`. Schedule status is `ASSIGNED` (server status `POSTED`, waiting for accept/decline) or `ACCEPTED`. `onCall` is `null` when the employee is not on the day’s roster.

`unsyncedCount` is what this person's phones last told the server they still hold (`POST /sync/report`). The device owns the offline queue, so show its own count.

### `GET /on-call?from=2026-11-01&to=2026-11-30`

Both query params optional. Default window is today through 30 days ahead. Only published shifts where this employee is primary or backup.

```json
{
  "data": {
    "items": [
      {
        "id": "uuid", "date": "2026-11-08", "zone": "NORTH", "status": "CONFIRMED", "role": "PRIMARY", "notes": "Call Grace first",
        "startTime": "08:30", "endTime": "20:00", "startsAt": "2026-11-08T14:30:00.000Z", "endsAt": "2026-11-09T02:00:00.000Z",
        "timeZone": "America/Chicago", "responseMinutes": 15
      }
    ]
  }
}
```

`role`: `PRIMARY` | `BACKUP`.

### `GET /on-call/shifts/:id`

```json
{
  "data": {
    "id": "uuid",
    "date": "2026-11-08",
    "startTime": "08:30",
    "endTime": "20:00",
    "startsAt": "2026-11-08T14:30:00.000Z",
    "endsAt": "2026-11-09T02:00:00.000Z",
    "timeZone": "America/Chicago",
    "responseMinutes": 15,
    "zone": "NORTH",
    "status": "CONFIRMED",
    "area": { "lat": 31.99, "lng": -102.07, "radiusFeet": 5280, "radiusMeters": 1609 },
    "workOrderCode": "WO-100",
    "assignmentId": "uuid",
    "role": "PRIMARY",
    "instructions": "Call Grace first",
    "supervisor": { "name": "Grace Hopper", "phone": "15550108888" }
  }
}
```

`zone`: `NORTH` | `SOUTH` | `CENTRAL` | `null`. The window, `responseMinutes` and `area` come from the office (Settings → On-call rules, or the shift itself) and are `null` until the office sets them. A shift that ends at or before its start time ends the next day. `workOrderCode` and `assignmentId` are `null` unless the office linked a job; `assignmentId` opens `GET /jobs/:id`, which only answers for the technician who has that job.

### `POST /on-call/shifts/:id/check-in`

Idempotent. Records a check-in message. It does not clock the employee in.

```json
{ "lat": 32.78, "lng": -96.8, "clientRequestId": "uuid" }
```

```json
{ "data": { "checkedInAt": "2026-11-07T14:22:00.000Z", "withinArea": true } }
```

`withinArea` is `true` or `false` against the shift’s `area`. It is `null` when no position was sent or the zone has no area yet. The check-in is saved either way.

---

## 4. Clock, GPS, offline sync

Bearer required.

### `GET /clock/status`

```json
{
  "data": {
    "status": "PAUSED",
    "timeEntryId": "uuid",
    "clockIn": "07:05",
    "clockInAt": "2026-11-07T13:05:00.000Z",
    "timeZone": "America/Chicago",
    "workDate": "2026-11-07",
    "workOrderCode": "WO-100",
    "customerName": "Acme",
    "category": "REGULAR",
    "pause": { "id": "uuid", "reason": "BREAK", "startedAt": "2026-11-07T16:00:00.000Z" }
  }
}
```

When clocked out the body is only `{ "status": "CLOCKED_OUT", "timeEntryId": null }`. `pause` is `null` unless status is `PAUSED`.

`category`: `REGULAR` | `OVERTIME` | `NON_BILLABLE` | `ON_JOB_TRAINING`. The clock-in request only accepts `REGULAR`, `ON_JOB_TRAINING`, and `NON_BILLABLE`. Overtime is assigned by payroll, not by the app.

### `GET /clock/geofence-check?workOrderId=&lat=&lng=`

Call this before clock-in if you want to warn the user. Clock-in itself is not blocked by the fence. It raises a GPS flag instead.

```json
{
  "data": {
    "withinGeofence": true,
    "radiusFeet": 500,
    "distanceMeters": 42,
    "gpsRequired": true
  }
}
```

`withinGeofence` and `distanceMeters` are `null` when the job site has no coordinates. Default radius is 500 feet when the location has none.

`workOrderId`, `lat`, and `lng` are required. A missing or non-numeric value returns **400** `VALIDATION_ERROR` with `details.workOrderId`, `details.lat`, and `details.lng`. It does not return 500.

### `POST /clock/in`

Idempotent. `409 ALREADY_CLOCKED_IN` if a shift is already open. `409 JOB_ON_HOLD` if the office put the job on hold: show the `message`, no time is recorded.

The first clock-in by a technician on the job starts it (the office sees "In progress"). To start the job without a clock-in, see `POST /jobs/:id/start`.

`formsMissingBeforeWork` in the answer lists the forms that are due before the work and are not sent yet: warn the technician and link to each form. It is `[]` when nothing is missing or the clock-in has no job. See `POST /jobs/:id/start` for its fields.

The office can choose to refuse work without those forms. It is off by default. When it is on, the clock-in returns `409 FORMS_MISSING_BEFORE_WORK` and no time is recorded: show the `message`, and offer the forms in `details.formsMissingBeforeWork`. An event sent through `POST /clock/sync` is never refused for this.

```json
{
  "workOrderId": "optional uuid",
  "assignmentId": "optional, accepted but not stored separately",
  "category": "REGULAR",
  "nonBillableReason": "required when category is NON_BILLABLE, max 200",
  "note": "optional, max 500",
  "lat": 32.78,
  "lng": -96.8,
  "accuracyM": 8,
  "capturedAt": "2026-11-07T13:05:00.000Z",
  "clientRequestId": "uuid"
}
```

All of those fields are optional except: `nonBillableReason` is required when `category` is `NON_BILLABLE`. If `category` is omitted, the employee’s `defaultTimeCategory` is used (`REGULAR` if they have none).

```json
{
  "data": {
    "status": "CLOCKED_IN",
    "timeEntryId": "uuid",
    "clockIn": "07:05",
    "clockInAt": "2026-11-07T13:05:00.000Z",
    "timeZone": "America/Chicago",
    "workDate": "2026-11-07",
    "workOrderCode": "WO-100",
    "customerName": "Acme",
    "category": "REGULAR",
    "pause": null,
    "gpsFlag": { "raised": false },
    "formsMissingBeforeWork": [
      { "formId": "uuid", "name": "Job Safety Analysis", "state": "NOT_FILED", "submissionId": null }
    ]
  }
}
```

When a flag is raised:

```json
"gpsFlag": {
  "raised": true,
  "id": "gps-flag-uuid",
  "type": "OUTSIDE_GEOFENCE",
  "explanationRequired": true
}
```

`gpsFlag.type`: `OUTSIDE_GEOFENCE` | `GPS_UNAVAILABLE` | `CLOCK_IN_FROM_HOME`.

New field `assignmentFlag`, same shape as `gpsFlag`: `raised` is `true` with `type` `NOT_ASSIGNED` when `workOrderId` is a job this person has no open assignment on. The clock-in still succeeds. It is a second flag beside `gpsFlag`, with its own notification (type `GPS_FLAG_NEEDS_EXPLANATION`) and its own explanation. An app that does not read the field can leave it: the notification leads to the same flag.

`GPS_UNAVAILABLE` means lat/lng were missing. `CLOCK_IN_FROM_HOME` means the point is inside the home fence and outside the job fence. A flag also creates a notification of type `GPS_FLAG_NEEDS_EXPLANATION`. The clock-in still succeeds. Send the user to the explanation screen with `gpsFlag.id`.

A clock-in with a `workOrderId` is kept as that job's time (also when it arrives through `POST /clock/sync`). It also goes on the sales ticket the technician filed for the job, or on the job's only ticket when they filed none: at clock-in if the ticket exists already, else when `POST /jobs/:id/sales-ticket` makes it. The phone sends and reads nothing new for this: no request or response field changed.

### `POST /clock/out`

Idempotent. Closes any open pause first. `409 NOT_CLOCKED_IN` if nothing is open.

```json
{
  "note": "optional, max 500",
  "lat": 32.78,
  "lng": -96.8,
  "accuracyM": 8,
  "capturedAt": "2026-11-07T23:00:00.000Z",
  "clientRequestId": "uuid"
}
```

```json
{
  "data": {
    "status": "CLOCKED_OUT",
    "timeEntryId": "uuid",
    "clockOut": "17:00",
    "clockInAt": "2026-11-07T13:05:00.000Z",
    "clockOutAt": "2026-11-07T23:00:00.000Z",
    "timeZone": "America/Chicago",
    "summary": {
      "workMinutes": 550,
      "breakMinutes": 30,
      "pauseMinutes": 45,
      "totalMinutes": 595
    },
    "gpsFlag": { "raised": false },
    "formsMissing": []
  }
}
```

`workMinutes` is total minus all pause minutes. `breakMinutes` counts only pauses whose reason is `BREAK`. `pauseMinutes` counts every pause. `formsMissing` lists the job’s required forms that are still open. The minutes are counted from the real instants, so a shift over midnight or longer than 24 hours is right. The clock-in and clock-out notes show in the time entry’s `notes`. A `capturedAt` more than 5 minutes before the clock-in is `400 VALIDATION_ERROR`.

Without `lat` and `lng` the clock-out still succeeds and raises a flag: `gpsFlag` is `{ "raised": true, "id": "uuid", "type": "GPS_UNAVAILABLE", "explanationRequired": true }`, with the same notification as at clock-in. One shift can have two flags, each with its own explanation. A clock-out away from the job raises none.

### `POST /clock/pause`

Idempotent. `409 NOT_CLOCKED_IN` or `409 ALREADY_PAUSED`.

```json
{
  "reason": "BREAK",
  "note": "required when reason is EQUIPMENT_ISSUE or OTHER, max 500",
  "photo": { "fileName": "pause.jpg", "mimeType": "image/jpeg", "contentBase64": "<base64>" },
  "capturedAt": "2026-11-07T16:00:00.000Z",
  "clientRequestId": "uuid"
}
```

`photo` is optional. See Files in section 1.

`reason` (required), one of:

`BREAK` · `WAITING_ON_CUSTOMER` · `EQUIPMENT_ISSUE` · `TRAVEL_STANDBY` · `ADMIN_TASK` · `NON_BILLABLE_CUSTOMER_DELAY` · `OTHER`

`EQUIPMENT_ISSUE` and `OTHER` without a `note` are `400 VALIDATION_ERROR`, also in `POST /clock/sync`: ask for the text before the pause is queued.

```json
{ "data": { "pauseId": "uuid", "startedAt": "2026-11-07T16:00:00.000Z" } }
```

### `POST /clock/resume`

Idempotent. `409 NOT_PAUSED` if nothing is paused.

```json
{ "capturedAt": "2026-11-07T16:30:00.000Z", "clientRequestId": "uuid" }
```

```json
{ "data": { "pauseId": "uuid", "endedAt": "2026-11-07T16:30:00.000Z", "pauseMinutes": 30 } }
```

### `POST /clock/sync` — replay offline events

Send events in the order they happened. Each event is applied with its own `clientRequestId`, so a replay of an event that already succeeded is a no-op. A `CLOCK_IN` made offline is kept even if the job was put on hold meanwhile. The batch itself always returns **200**. Per-event failures are inside `results`, not as an HTTP error.

```json
{
  "deviceId": "install-uuid",
  "events": [
    {
      "clientRequestId": "uuid-1",
      "type": "CLOCK_IN",
      "payload": { "workOrderId": "uuid", "lat": 32.78, "lng": -96.8, "capturedAt": "2026-11-07T12:05:00.000Z" }
    },
    {
      "clientRequestId": "uuid-2",
      "type": "PAUSE",
      "payload": { "reason": "BREAK", "capturedAt": "2026-11-07T16:00:00.000Z" }
    }
  ]
}
```

`type`: `CLOCK_IN` | `CLOCK_OUT` | `PAUSE` | `RESUME`. Max 100 events. `payload` is the same body as the matching live route, without `clientRequestId` (the server copies it from the event). `deviceId` (new, optional) is the phone that sends them; without it a failure is listed under the phone seen last. A failed event leaves the office's list when the same `clientRequestId` succeeds later.

```json
{
  "data": {
    "results": [
      { "clientRequestId": "uuid-1", "ok": true },
      {
        "clientRequestId": "uuid-2",
        "ok": false,
        "permanent": true,
        "error": { "code": "ALREADY_PAUSED", "message": "Already paused.", "status": 409 }
      }
    ]
  }
}
```

Drop `ok: true` events from the local queue. When `ok` is false, `permanent` tells the app what to do with the event:

| `permanent` | HTTP status on the replayed call | What the app does |
|---|---|---|
| `true` | 400, 403, 404, 409, 422 | Drop the event. Retrying will not succeed |
| `false` | anything else, including 500 | Keep the event and retry later |

### `GET /sync/status`

```json
{
  "data": {
    "pendingCount": 1, "failedCount": 0, "lastSyncedAt": "2026-11-07T14:22:00.000Z", "syncRequested": false,
    "devices": [{ "deviceId": "install-uuid", "status": "SYNCING", "appVersion": "1.4.0", "queued": 1, "failed": 0, "lastSyncLabel": "JUST NOW" }]
  }
}
```

What the office sees, over all phones this person is signed in on. `lastSyncedAt` is the last time one of them registered, clocked or synced. `syncRequested` (new) is `true` when the office pressed Force sync: send the queue now, then `POST /sync/report`. `failedCount` counts unread `OFFLINE_SYNC_FAILED` notifications when the server knows no device for this person.

### `POST /sync/report` — what the phone still holds (new)

The offline queue lives on the phone. This tells the office what is in it, so Mobile sync on the dashboard shows it. Send it after each sync, and after the technician deletes or retries an item.

```json
{
  "deviceId": "install-uuid",
  "items": [
    { "clientRequestId": "uuid-1", "type": "FORM_SUBMISSION", "status": "FAILED", "relatedTo": "JSA, WO-100", "createdAt": "2026-11-07T14:11:00.000Z", "errorMessage": "Server timeout", "sizeBytes": 48213 }
  ]
}
```

`items` is the whole queue (max 200) and replaces the last report; an empty list means all is sent. `type`: `TIME_EVENT` | `GPS_EVENT` | `FORM_SUBMISSION` | `FORM_DRAFT` | `PHOTO` | `NOTE` | `SIGNATURE` | `ADDITIONAL_FORM_REQUEST` | `TIME_CORRECTION` | `TIME_OFF` | `SALES_TICKET` | `CLOSEOUT` | `OTHER`. `status`: `QUEUED` | `FAILED`. It only lists the items; send each one with its own route. Returns **200** with the body of `GET /sync/status`. `404 DEVICE_NOT_REGISTERED`: call `POST /devices` first.

### `POST /clock/gps-explanation`

Idempotent. Resolves the GPS-flag notification.

```json
{
  "gpsFlagId": "uuid",
  "text": "required, max 500",
  "attachment": { "fileName": "note.jpg", "mimeType": "image/jpeg", "contentBase64": "<base64>" },
  "clientRequestId": "uuid"
}
```

```json
{ "data": { "id": "uuid", "status": "EXPLAINED" } }
```

### `GET /gps-flags`

Newest first, max 100.

```json
{
  "data": {
    "items": [
      { "id": "uuid", "type": "OUTSIDE_GEOFENCE", "event": "CLOCK_IN", "status": "OPEN", "eventAt": "2026-11-07T12:05:00.000Z", "workOrder": "WO-100" }
    ]
  }
}
```

`type`: as `gpsFlag.type`, and `NOT_ASSIGNED` (clocked in on a job without an assignment to it; `distanceFromJobMeters` can still be set). Show a type the app does not know as a flag without a special text.

`status`: `OPEN` (needs an explanation) | `EXPLAINED` (waiting on HR) | `RESOLVED` (HR accepted or rejected).

### `GET /gps-flags/:id`

```json
{
  "data": {
    "id": "uuid",
    "type": "CLOCK_IN_FROM_HOME",
    "event": "CLOCK_IN",
    "status": "OPEN",
    "timeEntryId": "uuid-or-null",
    "eventAt": "2026-11-07T12:05:00.000Z",
    "homeLocation": { "lat": 32.7, "lng": -96.7, "address": "1 Main St" },
    "jobLocation": { "lat": 32.9, "lng": -96.9 },
    "clockLocation": { "lat": 32.7, "lng": -96.7 },
    "distanceFromJobMeters": 1200,
    "explanation": null,
    "decisionNotes": null,
    "timeline": [
      { "at": "2026-11-07T12:05:00.000Z", "event": "FLAG_RAISED", "actor": "SYSTEM" }
    ]
  }
}
```

`event` is `CLOCK_IN` or `CLOCK_OUT`: which of the two was flagged. Any location object is `null` when that point was not captured. Timeline `event` after a decision is the HR decision string (`ACCEPTED` or `REJECTED`). `actor` is `SYSTEM`, `EMPLOYEE`, or `HR`.

---

## 5. Jobs, closeout, sales ticket

Bearer required. `:id` on these routes is the **assignment id** (`assignmentId`), not the work order id.

### `GET /jobs?tab=ASSIGNED&q=&page=1&pageSize=25`

`q` (optional, max 100) searches the work order code, title, customer and location inside the tab.

`tab`:

| Tab | What it returns |
|---|---|
| `ASSIGNED` (default) | Posted jobs waiting for accept or decline. Status on the card is `POSTED`. A job that was not answered in time is not here any more |
| `ACCEPTED` | Accepted jobs scheduled today or later |
| `RECENT` | Last 7 days, status `ACCEPTED`, `DECLINED`, `REASSIGNED`, or `CANCELLED`. Also jobs for a later day that were declined, reassigned, cancelled or not answered in time (`outcome` `EXPIRED`) |
| `COMPLETED` | Accepted jobs that have a closeout review |

```json
{
  "data": {
    "items": [
      {
        "assignmentId": "uuid",
        "workOrderId": "uuid",
        "workOrderCode": "WO-100",
        "title": "Tubing inspection",
        "customer": "Acme",
        "location": "Well 4",
        "scheduledDate": "2026-11-08",
        "startTime": "08:00",
        "endTime": "16:00",
        "status": "POSTED",
        "outcome": null,
        "respondBy": "2026-11-07T16:22:00.000Z",
        "priority": "HIGH",
        "jobType": "VISIT",
        "jobTruck": "DHS-1025",
        "serviceType": "FALL PROTECTION",
        "timeZone": "America/Chicago",
        "contactName": "Linda M.",
        "contactPhone": "15550107777",
        "formsRequired": 5,
        "formsSubmitted": 3,
        "photos": [
          {
            "id": "uuid",
            "capturedAt": "2026-11-07T18:00:00.000Z",
            "lat": 32.78,
            "lng": -96.8,
            "url": "https://pub-d677afd744524026bd18943715cd39ed.r2.dev/media/9335812228.jpg",
            "kind": "photo",
            "formName": "Job Safety Analysis",
            "columnName": "Site photo"
          }
        ]
      }
    ],
    "page": 1,
    "pageSize": 25,
    "total": 1
  }
}
```

`jobType` is the visit type: `VISIT` | `CALL` | `TASK`. `serviceType` is the kind of work as the office typed it (for example `FALL PROTECTION`); show that one on the card. `jobTruck` is the truck the office gave this technician for this job, by its fleet name (`DHS-1025`), or `null` when none was picked; it can change until the job is done, and it is not the technician’s usual truck (`assignedTruck` on the profile, which the `/fleet` calls use). `contactName` is the contact chosen for this job, else the site contact, else the customer’s main contact. `contactPhone` is that same person’s number, for the call and message buttons. `jobStatus` is where the job itself is: `OPEN`, `IN_PROGRESS`, `ON_HOLD`, `COMPLETE` or `ARCHIVED` (cancelled), while `status` is this technician’s own answer. `location`, `serviceType`, `contactName` and `contactPhone` may be `null`.

### `GET /jobs/:id`

Card fields above, plus:

```json
{
  "data": {
    "assignmentId": "uuid",
    "workOrderId": "uuid",
    "workOrderCode": "WO-100",
    "title": "Tubing inspection",
    "customer": "Acme",
    "location": "Well 4",
    "scheduledDate": "2026-11-08",
    "startTime": "08:00",
    "endTime": "16:00",
    "status": "POSTED",
    "jobType": "VISIT",
    "jobTruck": "DHS-1025",
    "serviceType": "FALL PROTECTION",
    "timeZone": "America/Chicago",
    "contactName": "Linda M.",
    "contactPhone": "15550107777",
    "formsRequired": 5,
    "formsSubmitted": 3,
    "outcome": null,
    "respondBy": "2026-11-07T16:22:00.000Z",
    "priority": "HIGH",
    "assignedAt": "2026-11-07T14:22:00.000Z",
    "responseWindowMinutes": 120,
    "decline": null,
    "reassigned": null,
    "dispatchContact": { "name": "Grace Hopper", "phone": "15550108888" },
    "notes": "Gate code 1234",
    "scope": "Purge and test the line",
    "site": {
      "name": "Well 4",
      "county": "Midland",
      "state": "TX",
      "lat": 31.99,
      "lng": -102.07,
      "geofenceRadiusFeet": 500,
      "geofenceRadiusMeters": 152,
      "gpsRequired": true,
      "accessNotes": "North gate",
      "musterPoint": "Parking pad",
      "siteContact": "Pat 555-0100"
    },
    "h2sRequired": false,
    "certificationWarning": null,
    "distanceFromHomeMeters": 84000,
    "supervisor": { "name": "Grace Hopper", "phone": "15550108888" },
    "photos": [
      {
        "url": "https://pub-d677afd744524026bd18943715cd39ed.r2.dev/media/9335812228.jpg",
        "kind": "photo",
        "formName": "Job Safety Analysis",
        "columnName": "Site photo"
      }
    ]
  }
}
```

`outcome`: `null` while the job waits for an answer. Otherwise `EXPIRED` (still `POSTED`, but `respondBy` or the day of the job has passed), `ACCEPTED`, `DECLINED`, or `REASSIGNED`. Choose the screen by `outcome`, not by `status`.

`respondBy` is the moment the time to answer ends, while status is `POSTED`; otherwise `null`. It is the time the office posted the job plus the time it allows (2 hours unless an admin changes it), and starts again when the office posts the job again. Without a limit it is the day of the job. `responseWindowMinutes` is that time in minutes, or `null` without a limit. No notice is sent when it ends: count down to `respondBy` in the app, then load the job again.

`priority` is `HIGH` or `NORMAL`, set by the office. `assignedAt` is when the job was sent to this technician. `decline` is `{ reason, notes, declinedAt }` on a declined job. `reassigned` is `{ reassignedAt, newTechnician }` on a job given to someone else; `newTechnician` may be `null`. `dispatchContact` is who to call about the assignment: the supervisor, else the company’s number; its `phone` may be `null`, then offer `POST /jobs/:id/request-help`.

`h2sRequired` is true when the work-order title, scope or notes, or the assignment notes contain “h2s”. `scope` is what the office wrote about the work, or `null`; when the assignment has no notes of its own, `notes` starts with it too, for older app versions. `formsRequired` counts the extra forms chosen for this one job. `certificationWarning` is a string when dispatch flagged a cert conflict, otherwise `null`. `site` and `supervisor` may be `null`.

`photos` is the same list on the job list, job detail, and closeout. Each `url` is a standard file in the `dhs-gocanvas-media` bucket, or a photo added with `POST /jobs/:id/photos`. A `url` that starts with `/` is on the API’s own host. `id`, `capturedAt`, `lat` and `lng` are missing or `null` on photos imported from GoCanvas. Restricted files are not included. A job with no indexed photos returns `photos: []`. A form submission returns only the photos whose form name matches that form.

`geofenceRadiusFeet` comes from the location. When that value is missing or not a positive number, the API uses 500 feet. `geofenceRadiusMeters` is that radius converted to meters. `distanceFromHomeMeters` is null until `GET /me` has a `homeLocation` with coordinates.

### `POST /jobs/:id/accept`

Idempotent. Only when status is `POSTED`. Otherwise `409 INVALID_STATE`. `409 ASSIGNMENT_EXPIRED` when the time to answer has passed: show the expired screen. `409 INVALID_MOVE` if the job is on hold, cancelled or finished: show the `message`.

```json
{ "clientRequestId": "uuid" }
```

```json
{ "data": { "assignmentId": "uuid", "status": "ACCEPTED", "acceptedAt": "2026-11-07T14:22:00.000Z" } }
```

### `POST /jobs/:id/decline`

Idempotent. Only when status is `POSTED` and the time to answer has not passed (`409 ASSIGNMENT_EXPIRED`). The office sees the reason on the dispatch board, in the job’s history and in its notifications.

```json
{
  "reason": "SCHEDULE_CONFLICT",
  "notes": "required when reason is OTHER, max 500",
  "clientRequestId": "uuid"
}
```

`reason`: `NOT_AVAILABLE` | `WRONG_ASSIGNMENT` | `CERTIFICATION_ISSUE` | `EQUIPMENT_ISSUE` | `SCHEDULE_CONFLICT` | `OTHER`.

```json
{ "data": { "assignmentId": "uuid", "status": "DECLINED", "declinedAt": "2026-11-07T14:22:00.000Z" } }
```

### `POST /jobs/:id/start`

Starts the job without a clock-in: the office sees "In progress", and no time is recorded. The first clock-in on the job still does the same by itself, so the app may use either. No body. Safe to send again: a job that is already in progress stays as it is, and the list is always the current one.

```json
{
  "data": {
    "assignmentId": "uuid",
    "workOrderId": "uuid",
    "workOrderCode": "WO-100",
    "jobStatus": "IN_PROGRESS",
    "formsMissingBeforeWork": [
      { "formId": "uuid", "name": "Job Safety Analysis", "state": "NOT_FILED", "submissionId": null }
    ]
  }
}
```

`formsMissingBeforeWork` lists the forms that are due before the work and still have to be sent. `state` is `NOT_FILED`, or `RETURNED` when the office sent it back; then `submissionId` is the form to correct.

| Answer | When |
|---|---|
| `409 FORMS_MISSING_BEFORE_WORK` | Only when the office turned the refusal on. The job is not started. `details.formsMissingBeforeWork` has the same list |
| `409 JOB_ON_HOLD` | The office put the job on hold |
| `409 INVALID_STATE` | The technician declined the job or was taken off it |
| `409 INVALID_MOVE` | The job is cancelled or finished |
| `409 CLIENT_RECORD` | Imported from the client, read-only |

### `POST /jobs/:id/request-help`

Idempotent. Sends a message to the supervisor about this job.

`issueType` is required: `SAFETY_ISSUE` | `EQUIPMENT_ISSUE` | `CUSTOMER_ISSUE` | `SCHEDULE_ISSUE` | `FORM_DOCUMENT_ISSUE` | `OTHER`.

```json
{
  "issueType": "SAFETY_ISSUE",
  "note": "optional, max 500",
  "photo": { "fileName": "gauge.jpg", "mimeType": "image/jpeg", "contentBase64": "<base64>" },
  "clientRequestId": "uuid"
}
```

`photo` is optional: one picture, the same kinds and size as `POST /jobs/:id/photos`.

```json
{ "data": { "id": "uuid", "code": "ISS-000012", "workOrderCode": "WO-100", "issueType": "SAFETY_ISSUE", "note": "Gas alarm at the wellhead", "photoUrl": null, "status": "OPEN", "sentAt": "2026-11-07T14:22:00.000Z" } }
```

`code` is the reference number to show on "Issue submitted"; the office sees and finds the issue by it. Later answers and `DONE` come from `GET /supervisor/messages`.

### `POST /jobs/:id/photos`

Idempotent. Saves one photo against the job. The job must be `ACCEPTED`, otherwise `409 INVALID_STATE`. JPEG, PNG, WebP, HEIC or GIF, about 5 MB at most.

```json
{
  "photo": { "fileName": "site.jpg", "mimeType": "image/jpeg", "contentBase64": "<base64>" },
  "formName": "optional, max 200",
  "columnName": "optional, max 200",
  "lat": 32.78,
  "lng": -96.8,
  "capturedAt": "2026-11-07T18:00:00.000Z",
  "clientRequestId": "uuid"
}
```

Only `photo` is required. Send `lat` and `lng` together. The answer is the photo as it then appears in `photos[]`:

```json
{ "data": { "id": "uuid", "url": "https://…/uploads/mobile/jobs/uuid-site.jpg", "kind": "photo", "formName": null, "columnName": null, "capturedAt": "2026-11-07T18:00:00.000Z", "lat": 32.78, "lng": -96.8 } }
```

### `GET /jobs/:id/notes`

Notes written on the job from the phone by anyone on it, newest first, max 100. `mine` is true for the technician's own.

```json
{ "data": { "items": [{ "id": "uuid", "text": "Customer released at 4 PM", "at": "2026-11-07T14:22:00.000Z", "by": "Ada Lovelace", "mine": true }] } }
```

### `POST /jobs/:id/notes`

Idempotent. "Save note" on the clock-in screen: it needs no clock-in. The job must be `ACCEPTED`, otherwise `409 INVALID_STATE`. The office reads it in the work order's history. Text that was not saved when the technician confirms the clock-in goes in the `note` of `POST /clock/in` instead, not in both.

```json
{ "text": "required, max 500", "clientRequestId": "uuid" }
```

The answer is the note as it then appears in `items[]`.

### `GET /jobs/:id/forms` — Documents tab

Every form of the job in one list with where it stands: the required ones first, then others this job has.

```json
{
  "data": {
    "required": 2, "submitted": 1, "missing": 1, "canStart": true,
    "items": [
      {
        "formId": "uuid", "title": "Job Safety Analysis", "required": true, "stage": "BEFORE_WORK", "state": "DRAFT",
        "submissionId": "uuid", "mine": true, "submittedAt": null, "submittedBy": null, "lastEditedAt": "2026-11-07T14:22:00.000Z", "returnReason": null, "addedAt": null
      }
    ],
    "requests": [{ "id": "uuid", "code": "AFR-M-100", "formRequested": "Hot Work Permit", "urgency": "MEDIUM", "workStopped": false, "status": "PENDING", "createdAt": "2026-11-07T14:22:00.000Z" }]
  }
}
```

- `state`: `NOT_STARTED` | `DRAFT` | `SUBMITTED` | `RETURNED` | `APPROVED`. `returnReason` is the office’s, for `RETURNED`.
- `addedAt`: when a request for an additional form put it on the job, else `null`. Show it as "Newly added".
- `stage`: `BEFORE_WORK` | `BEFORE_CLOSEOUT`, or `null` for a form that is not required.
- `canStart`: `false` when a before-work form is missing and the office refuses the start without it. Clock-in and `POST /jobs/:id/start` then answer `FORMS_MISSING_BEFORE_WORK`: disable the button.
- `submissionId` opens the filing with `GET /forms/submissions/:id`, only when `mine` is `true`. A form another technician sent counts for the whole job.
- `requests`: the additional forms this technician asked for on this job.

### `GET /jobs/:id/equipment` — Equipment tab

This technician’s truck for the job and the items the office put on it, with the fleet’s own answer for each.

```json
{
  "data": {
    "items": [
      {
        "code": "GM-0001", "kind": "ITEM", "name": "Gas monitor", "type": "GAS MONITOR", "serial": "SN-1001",
        "calibration": "EXPIRED", "calibrationDueOn": "2026-11-01", "state": "NEEDS_ATTENTION", "problems": ["The calibration of GM-0001 is overdue."]
      }
    ]
  }
}
```

- `state`: `READY` | `NEEDS_ATTENTION` | `NOT_USABLE` | `NOT_CHECKED` (nothing on record to judge it by). Show `problems` as they are.
- `kind`: `TRUCK` | `ITEM`. `name`, `type`, `serial`, `calibration` and `calibrationDueOn` may be `null`.
- Empty `items`: the office put nothing on the job. It does so on the work order, tab Crew & equipment.

### `GET /jobs/:id/time` — Time tab

This technician’s time on the job, newest first, whatever the week. Items have the same fields as in `GET /timesheet`.

```json
{
  "data": {
    "timeZone": "America/Chicago",
    "totals": { "hoursWorked": 8.5, "totalMinutes": 540, "billableMinutes": 510, "nonBillableMinutes": 30 },
    "items": [
      {
        "id": "uuid", "code": "TE-000421", "workDate": "2026-11-07", "clockIn": "07:05", "clockOut": "16:05",
        "clockInAt": "2026-11-07T13:05:00.000Z", "clockOutAt": "2026-11-07T22:05:00.000Z", "inProgress": false, "hours": 8.5,
        "category": "REGULAR", "status": "PENDING", "locked": false, "gpsFlagged": false, "editRequestStatus": null
      }
    ]
  }
}
```

### `PUT /jobs/:id/travel` — miles and extra costs

Idempotent. What this technician drove and paid for the job. The job must be `ACCEPTED`; once the closeout is accepted, `409 INVALID_STATE`.

```json
{ "mileage": 42.5, "extraCosts": [{ "item": "Parking", "amount": 25.5 }], "clientRequestId": "uuid" }
```

```json
{ "data": { "mileage": 42.5, "mileageUnit": "MI", "extraCosts": [{ "item": "Parking", "amount": 25.5 }], "extraCostsTotal": 25.5 } }
```

A field left out stays as it was; `"mileage": null` clears it and `"extraCosts": []` says there were none. `extraCosts` is the whole list, 20 at most. The office sees both on the closeout. Nothing here is billed by itself: what the customer pays goes on the sales ticket.

### `GET /jobs/:id/closeout`

```json
{
  "data": {
    "workOrderCode": "WO-100",
    "status": "NOT_SUBMITTED",
    "customer": "Acme",
    "location": "Well 4",
    "jobDate": "2026-11-07",
    "assignedTech": "Ada Lovelace",
    "hoursWorked": 7.25,
    "totalMinutes": 512,
    "billableMinutes": 435,
    "nonBillableMinutes": 77,
    "truck": "TRK-42",
    "jobTruck": "DHS-1025",
    "mileage": 42.5,
    "mileageUnit": "MI",
    "extraCosts": [{ "item": "Parking", "amount": 25.5 }],
    "extraCostsTotal": 25.5,
    "purchaseOrder": { "code": "PO-2026-0847", "amount": 1240 },
    "purchaseOrders": [{ "code": "PO-2026-0847", "amount": 1240 }],
    "salesTicket": { "id": "uuid", "code": "ST-100", "status": "SUBMITTED", "amount": 850, "total": 800, "verifiedBy": "Ada Lovelace", "verifiedAt": "2026-11-07T22:47:00.000Z" },
    "formsRequired": 3,
    "formsSubmitted": 2,
    "photoCount": 5,
    "signatureCount": 2,
    "formsMissing": ["JSA"],
    "flaggedItems": [
      { "code": "FORM_MISSING", "message": "JSA not submitted" },
      { "code": "SALES_TICKET_MISSING", "message": "Sales ticket not created" }
    ],
    "canSubmit": false,
    "photos": [
      {
        "url": "https://pub-d677afd744524026bd18943715cd39ed.r2.dev/media/9335812228.jpg",
        "kind": "photo",
        "formName": "Job Safety Analysis",
        "columnName": "Site photo"
      }
    ]
  }
}
```

`totalMinutes` is clocked time with pauses; pauses count as non-billable, and an open shift counts once it is closed. `mileage` and `extraCosts` are what this technician saved with `PUT /jobs/:id/travel`, and `null` until then; missing ones do not stop the closeout. `purchaseOrder` is the first vendor PO on the job or `null`, `purchaseOrders` is all of them, and an `amount` may be `null`. `truck` is the technician’s assigned truck; `jobTruck` is the one the office picked for this job, or `null`. `signatureCount` counts the signatures on submitted forms and imported signature files.

`salesTicket` is `null` until one exists. Its `amount` is the technician’s own lines; `total` is what the ticket comes to with the office’s corrections and discounts, `null` when `amount` is. Submit is allowed only when `canSubmit` is true (no missing required forms, and a sales ticket that is not waiting for a correction). While the technician's ticket is `RETURNED`, `flaggedItems` has `SALES_TICKET_RETURNED`: correct it with `PUT /jobs/:id/sales-ticket` first. `status` before submit is `NOT_SUBMITTED`, or the review’s current status if one was already saved.

### `POST /jobs/:id/closeout`

Idempotent. `422 CLOSEOUT_INCOMPLETE` with `details.items` equal to `flaggedItems` when `canSubmit` is false.

```json
{
  "notes": "optional, max 1000",
  "signature": { "fileName": "signature.png", "mimeType": "image/png", "contentBase64": "<base64>" },
  "clientRequestId": "uuid"
}
```

`signature` is optional. See Files in section 1.

```json
{ "data": { "id": "review-uuid", "status": "SUBMITTED" } }
```

A job has one closeout. The answer is the same in each of these cases, and nothing a technician sends is refused or dropped because of another technician:

- **Sent again after a return, by anyone on the job:** it replaces the returned one. The office still sees the earlier round, its notes and the reason it was returned.
- **Sent by a second technician while the first one's is with the office:** the notes and signature are added to that closeout under the technician's name. The first technician's notes, signature and ticket stay. `id` is the id of that one closeout.
- **Job on hold:** the closeout is kept and the job stays on hold.
- `409 INVALID_STATE` only when the closeout is already accepted.

The job completes by itself once its forms are filed, the closeout is accepted and every sales ticket on it is approved. The phone sends nothing for that. After it, the closeout status reads `APPROVED` and the tickets are read-only, as before.

### `GET /jobs/:id/closeout/status`

```json
{
  "data": {
    "status": "NEEDS_REVIEW",
    "workOrderCode": "WO-100",
    "decisionNote": "Add the pressure readings.",
    "flaggedItems": [{ "code": "HOURS_VARIANCE", "message": "Hours variance: 7.0 H worked vs 8.0 H on ticket (+1.0 H)" }],
    "submittedAt": "2026-11-07T22:50:00.000Z",
    "submittedBy": "Ada Lovelace",
    "notes": "Job complete.",
    "onHold": false,
    "decidedAt": "2026-11-08T14:00:00.000Z",
    "decidedBy": "Grace Hopper"
  }
}
```

Mapped status: no review → `NOT_SUBMITTED`. Review `ACCEPTED` → `APPROVED`. Review `RETURNED` → `NEEDS_REVIEW`. Anything else → `SUBMITTED`. When nothing has been submitted, only `status`, `workOrderCode` and an empty `flaggedItems` come back.

`submittedAt` is when it was last sent. `decidedAt` and `decidedBy` are the office’s last answer, `null` while it waits for one. `onHold` is `true` while the office keeps a sent closeout waiting. For `NEEDS_REVIEW`, and while `onHold` is `true`, `decisionNote` is what the office wrote and `flaggedItems` what the job still misses now plus what the office's checks say: `HOURS_VARIANCE` (clocked time and sales tickets differ by half an hour or more) and `PO_OVER_THRESHOLD`. It may be empty. Those two do not stop a new closeout: `canSubmit` does not look at them.

### `GET /jobs/:id/sales-ticket`

This technician’s ticket for the job. `404 NOT_FOUND` before there is one.

```json
{
  "data": {
    "id": "uuid", "code": "ST-M-…", "status": "RETURNED", "workOrderCode": "WO-100", "customer": "Acme",
    "lineItems": [{ "item": "Technician labor", "hours": 8, "rate": 95, "amount": 760, "unit": "HOUR" }],
    "details": { "purchaseType": "RESALE", "purchaseOrder": "PO-4410", "serviceStart": "2026-11-07" },
    "locationSignUrl": "https://…", "signatureUrl": "https://…",
    "notes": null, "amount": 760, "verifiedBy": "Ada Lovelace", "verifiedAt": "2026-11-07T22:47:00.000Z", "canCorrect": true,
    "officeLines": [{ "kind": "DISCOUNT", "label": "Discount", "amount": -50, "reason": "Agreed with the customer", "by": "Grace Hopper", "at": "2026-11-08T13:50:00.000Z" }],
    "total": 710, "version": 1,
    "returned": {
      "at": "2026-11-08T14:00:00.000Z", "by": "Grace Hopper", "note": "Hours do not match", "dueBackBy": "2026-11-09T14:00:00.000Z",
      "corrections": [
        { "field": "LINE", "issue": "Technician labor", "expected": "7 hours" },
        { "field": "PO REFERENCE", "issue": "To be corrected", "expected": "" }
      ]
    }
  }
}
```

`returned` is `null` unless `status` is `RETURNED`. `note` is why it came back; the office always writes one (only a ticket returned before this rule can have `null`). `dueBackBy` is `null` when the office asked for no date. `corrections` is what the office ticked:

- `field`: `LINE` for one line of the ticket, else `HOURS`, `RATE`, `SERVICE ITEM`, `MILEAGE`, `PO REFERENCE`, `LOCATION`, `SIGNATURE`, `NOTES` or `OTHER`. More can be added: show an unknown one as it is.
- `issue`: for `LINE` the item of that line, else what is wrong, or `To be corrected` when the office wrote nothing more.
- `expected`: what it should be, or an empty string.

`officeLines` are corrections and discounts the office put on the ticket itself, oldest first; empty when there are none. They are read-only and never part of `lineItems`: do not send them back. `kind` is `CORRECTION` or `DISCOUNT`, `amount` is signed. `amount` of the ticket stays the sum of `lineItems`; `total` is `amount` plus the office lines.

`version` is `1` for what was sent first and goes up by one each time the ticket is sent again with PUT.

`canCorrect` is `false` once the ticket can no longer be changed with PUT.

### `POST /jobs/:id/sales-ticket`

Idempotent. `409 ALREADY_EXISTS` if a ticket already exists. Correct it with PUT.

```json
{
  "lineItems": [
    { "item": "Technician labor", "hours": 8, "rate": 95, "unit": "HOUR" },
    { "item": "Inspection tag", "hours": 5, "rate": 10, "unit": "EACH" }
  ],
  "notes": "optional, max 1000",
  "details": {
    "employeeType": "SALES PERSON", "purchaseType": "RESALE", "shippingMethod": "IN-PERSON PICK UP", "purchaseOrder": "PO-4410",
    "serviceType": "OILFIELD SERVICES", "serviceStart": "2026-11-07", "serviceEnd": "2026-11-08", "customerComments": "optional, max 1000"
  },
  "locationSign": { "fileName": "sign.jpg", "contentBase64": "…" },
  "signature": { "fileName": "signature.png", "contentBase64": "…" },
  "clientRequestId": "uuid"
}
```

1–50 lines. `hours` and `rate` are numbers ≥ 0. `item` is required. For miles or days, `hours` holds the quantity and `item` says so (`Mileage`, `per mile`, `miles`, `per day`, `day rate`, `daily`): the office then does not count it as hours worked.

`unit` is optional: `HOUR`, `DAY`, `MILE` or `EACH`. Send it: `hours` holds the quantity of every line, and only `EACH` tells the office that five tags are not five hours. Without it the unit is read from `item`; a name that says none counts as hours, as before.

`details`, `locationSign` and `signature` are optional, and so is every field of `details`. `shippingMethod` is `IN-PERSON PICK UP` or `REGULAR SHIPPING`; the types are free text (100 characters). `serviceEnd` cannot be before `serviceStart`. Both files must be pictures. In a PUT, one that is left out keeps what was sent before; `details` is replaced as a whole.

```json
{ "data": { "id": "uuid", "code": "ST-M-…", "status": "SUBMITTED", "amount": 760, "verifiedBy": "Ada Lovelace", "verifiedAt": "2026-11-07T22:47:00.000Z" } }
```

`amount` is the sum of `hours * rate`. `verifiedBy` / `verifiedAt` are who sent the ticket and when; a correction sets them again.

### `PUT /jobs/:id/sales-ticket`

Same body. `409` with code `NOT_FOUND` and message “No sales ticket to correct.” when none exists. Replaces the lines and sets status back to `SUBMITTED`. The ticket as it was stays readable for the office. A discount of the office stays on; a correction of the office comes off, because it was about the lines that are replaced now. Read the ticket again to show them. Same response shape as create. Also clears a `SALES_TICKET_NEEDS_CORRECTION` notification for that ticket.

---

## 6. Forms and scope-change requests

Bearer required.

### `GET /forms?tab=REQUIRED&workOrderId=&q=`

`q` (optional, max 100) searches the form title and code inside the tab.

Every tab also returns the job the screen is about and its counts:

```json
{
  "data": {
    "activeJob": { "assignmentId": "uuid", "workOrderId": "uuid", "workOrderCode": "WO-100", "title": "Tubing inspection", "location": "Well 4" },
    "progress": { "required": 3, "submitted": 2, "drafts": 2 },
    "items": []
  }
}
```

`activeJob` is the job in `workOrderId`, else the one clocked in to, else today’s accepted job. Both are `null` when there is none. `GET /jobs/{assignmentId}/forms` lists every form of that job with its status, the sent ones too.

`workOrderId` is optional. Without it, `REQUIRED` holds the required forms of every job this technician accepted that is not over, the next job first.

| Tab | Items |
|---|---|
| `REQUIRED` (default) | Required forms that still have to come in, one line per job: not sent by anyone yet, or returned by the office. One with a draft of this employee is in `DRAFT` |
| `OPTIONAL` | Active forms that are not required and have no draft or submission |
| `DRAFT` | This employee’s drafts |
| `SUBMITTED` | This employee’s non-draft submissions |

`REQUIRED` / `OPTIONAL` item:

```json
{ "formId": "uuid", "code": "JSA", "title": "Job Safety Analysis", "description": "Hazard assessment for the work order", "version": "V1.0", "required": true, "stage": "BEFORE_WORK", "workOrderId": "uuid", "workOrderCode": "WO-100", "state": "NOT_STARTED", "submissionId": null }
```

`description` may be `null`. `workOrderId`, `workOrderCode`, `state` and `submissionId` are on `REQUIRED` items only. `state` is `NOT_STARTED` or `RETURNED`. On a returned form open the correction with `submissionId`; it is `null` when a colleague filed it, who has to correct it.

`DRAFT` / `SUBMITTED` item:

```json
{
  "submissionId": "uuid",
  "code": "SFS-M-…",
  "title": "Job Safety Analysis",
  "formCode": "JSA",
  "formId": "uuid",
  "status": "SUBMITTED",
  "workOrderId": "uuid",
  "workOrderCode": "WO-100",
  "submittedAt": "2026-11-07T18:00:00.000Z",
  "updatedAt": "2026-11-07T18:00:00.000Z",
  "review": { "state": "RETURNED", "round": 1, "reason": "Name the hazard", "decidedAt": "2026-11-07T20:00:00.000Z", "decidedBy": "Grace Hopper" }
}
```

`submittedAt` is `null` on a draft.

`review` is what the office decided. It is `null` on a draft and on the client’s older forms (`source: "HANDOFF"`).

| `review.state` | Meaning |
|---|---|
| `WAITING` | Nobody decided yet, or it was sent again. `reason`, `decidedAt` and `decidedBy` are `null`. A form the office set to need no approval stays `WAITING` too, unless a manager returns it: nothing waits for it |
| `RETURNED` | It came back. `reason` says what to correct. Send it again (below) |
| `APPROVED` | Nothing to do. `reason` is the office’s note, or `null` |

`round` is 1 for the form as first sent and goes up by one each time it is sent again. `status` stays `SUBMITTED` all the time, so a returned form stays in the `SUBMITTED` tab: do not fill in a new copy, correct this one. Until it is sent again it counts as not filed for the job, so the closeout’s form list and `progress` can go back.

### `GET /forms/:formId/template`

Canonical path. `:formId` may be the form id **or** the form code (`SF-MOBILE-JSA`).

`GET /forms/templates/:id` is the same handler. Wire the Forms module to the canonical path. The alias stays so an older client does not 404.

```json
{
  "data": {
    "formId": "uuid",
    "code": "SF-MOBILE-JSA",
    "title": "Job Safety Analysis",
    "version": "V1.0",
    "fieldTypes": ["TEXT", "NUMBER", "DATE", "TIME", "CHECKBOX", "SINGLE_CHOICE", "MULTIPLE_CHOICES", "DROPDOWN", "GPS", "PHOTO", "SIGNATURE"],
    "definition": {
      "schemaVersion": 1,
      "sections": [
        {
          "key": "job",
          "title": "Job details",
          "required": true,
          "order": 1,
          "fields": [
            {
              "key": "site",
              "label": "Site",
              "type": "TEXT",
              "required": true,
              "order": 1,
              "placeholder": "Well or pad name",
              "options": [],
              "displayOnly": false,
              "collectsFile": false,
              "defaultValue": null,
              "validation": {},
              "visibleWhen": null
            }
          ]
        }
      ]
    }
  }
}
```

`fieldTypes` is the full set the app should know how to render: `TEXT`, `NUMBER`, `STATIC_TEXT`, `CALCULATOR`, `RATING`, `DROPDOWN`, `SINGLE_CHOICE`, `MULTIPLE_CHOICES`, `PHOTO`, `SIGNATURE`, `DRAWING`, `STATIC_IMAGE`, `DATE`, `TIME`, `GPS`, `CHECKBOX`, `LINK`, `MIRROR`, `BARCODE`.

Render `definition.sections` in `order`. Post `values` keyed by each field’s `key`. A form whose stored definition is empty returns `sections: []`, not an error. `PHOTO`, `SIGNATURE`, and `DRAWING` set `collectsFile` to true. Send those answers as a FileInput object inside `values`, or use the top-level `signature` field for the form signature.

The office can publish a form at any time (Safety → Form templates). Only published forms are in `GET /forms`; the template of any other form answers `404`. A form taken off the phones answers `404` on `template`, `draft` and `submissions` too; a returned form can still be read and sent again.

The office can also say that only admins and supervisors file a form. For anybody else it is not in the `OPTIONAL` tab and answers `404`, unless one of their accepted jobs requires it: then it is in `REQUIRED` and works as any other form.

**Versions.** When an admin changes a form that is on the phones, `version` goes up at once (`V1.0`, then `V2.0`). Send the version the technician filled in as `formVersion` with the draft and the submission (below).

The ready-made safety forms use more of this than the forms before them:

- **Conditions.** `visibleWhen` is `{ "field": "<key>", "equals": <value> }`: show the field only while that answer is exactly this value. `equals` is a text such as `"YES"` for a choice, or `true` for a checkbox. A hidden field is never checked, also when it is `required`. Leave hidden answers out of `values`. When every field of a section is hidden, hide the section.
- **Lines.** There are no repeating groups. People, gas readings and equipment are a fixed number of numbered lines: key `crew__2__name`, label `2. NAME`. Only line 1 can be `required`. Lines left empty are not shown in the office, so the app may show one line and an "Add another" button for the next.
- **Checkbox.** Leave a checkbox nobody touched out of `values`. `false` is an answer: the office sees it as "No".
- **Words to read.** `STATIC_TEXT` is text the technician reads before the question under it, such as the steps of a life-saving rule. The text is the `label`; show its line breaks. It has no answer: send nothing for it.
- **Length.** A form can have about 300 fields (about 90 before the numbered lines). Draw the list lazily and save drafts often.
- **Lines that were started.** `validation.requiredInLine: true` marks a question that must be answered once anything else on its line (`reading__2__…`) is. An untouched line asks for nothing. Mark these with a * when the line is open; the server checks them on submit (`400`), never on a draft.
- **Photos.** `validation.maxPhotos`, when it is there, is the most pictures that question takes. A `PHOTO` answer is one file or a list of up to 10: `[ "<url already stored>", { "fileName": "2.jpg", "contentBase64": "…" } ]`. Send the list as it should be: a picture left out of it is gone. A text that is not an address answers `400`.
- **Files.** One request, all files together, must stay under 12 MB: make pictures and signatures small before sending.

### `PUT /forms/:formId/draft`

Idempotent. Creates a draft or updates the existing draft for this employee + form + work order.

```json
{
  "workOrderId": "optional uuid",
  "values": { "site": "Wolfcamp 12-4H", "h2s": true },
  "signature": { "fileName": "signature.png", "mimeType": "image/png", "contentBase64": "<base64>" },
  "capturedAt": "2026-11-07T18:00:00.000Z",
  "lat": 32.78,
  "lng": -96.8,
  "deviceId": "optional, max 100; comes back in meta",
  "formVersion": "optional: the template's version it was filled in on",
  "clientRequestId": "uuid"
}
```

`formVersion` is new and optional. With it the form is checked against, and kept as, the version the technician saw, also when the office published a newer one before the phone had a connection. Without it, or with a version that does not exist, it is the version that is on the phones now, as before; a question that is new and required can then answer `400`. `formVersion` in the response is the one it was kept as.

`values` is required (use `{}` if the form is still empty). `workOrderId` must be a job this technician has or had: `404` otherwise.

Saving again replaces the answers, with two exceptions. A `signature` that is left out stays (`null` removes it). A file answer sent as `null` stays (leave the key out to remove it).

```json
{ "data": { "submissionId": "uuid", "code": "SFS-M-…", "status": "DRAFT", "formVersion": "V1.0", "title": "Job Safety Analysis", "workOrderCode": "WO-100", "submittedAt": null, "submittedBy": "Ada Lovelace", "savedAt": "2026-11-07T17:40:00.000Z" } }
```

### `POST /forms/:formId/submissions`

Same body as save-draft. Same response, with `status: "SUBMITTED"` and `submittedAt`: all the "Form submitted" screen shows. If a draft exists for the same employee, form, and work order, that draft is promoted. It does not create a second row.

A form sent for a work order can be the last thing the job was waiting for. The job then completes in the same call; the response does not change. A form for a job that is on hold, cancelled or finished is still saved.

### `GET /forms/submissions/:id`

`:id` is `submissionId`.

```json
{
  "data": {
    "submissionId": "uuid",
    "code": "SFS-M-…",
    "status": "SUBMITTED",
    "form": {
      "id": "uuid",
      "title": "Job Safety Analysis",
      "version": "V1.0",
      "definition": { "schemaVersion": 1, "sections": [] }
    },
    "values": { "site": "Wolfcamp 12-4H", "h2s": true },
    "meta": {
      "employee": "Ada Lovelace",
      "hasSignature": false,
      "capturedAt": "2026-11-07T18:00:00.000Z",
      "gps": { "lat": 32.78, "lng": -96.8 },
      "source": "MOBILE"
    },
    "submittedAt": "2026-11-07T18:00:00.000Z",
    "photos": [
      {
        "url": "https://pub-d677afd744524026bd18943715cd39ed.r2.dev/media/9335812228.jpg",
        "kind": "photo",
        "formName": "Job Safety Analysis",
        "columnName": "Site photo"
      }
    ],
    "review": { "state": "RETURNED", "round": 1, "reason": "Name the hazard", "decidedAt": "2026-11-07T20:00:00.000Z", "decidedBy": "Grace Hopper" },
    "keptFiles": ["sitePhoto"],
    "workOrderId": "uuid", "workOrderCode": "WO-100", "customerName": "Acme", "location": "Well 4",
    "submittedBy": "Ada Lovelace",
    "signatureUrl": null,
    "resubmissionCode": null,
    "sections": [{ "key": "hazards", "title": "Hazards", "state": "NEEDS_CORRECTION" }],
    "rounds": [
      { "round": 1, "sentAt": "2026-11-07T18:00:00.000Z", "decisions": [{ "decision": "RETURNED", "reason": "Name the hazard", "sections": ["hazards"], "decidedBy": "Grace Hopper", "decidedAt": "2026-11-07T20:00:00.000Z" }] }
    ]
  }
}
```

`sections[].state` is `COMPLETE`, `NEEDS_CORRECTION` (the office marked it), `NOT_SIGNED` or `INCOMPLETE`. `rounds` has the newest first. `resubmissionCode` is the form’s code with `-R1`, `-R2` … once it was sent again. A draft has no `sections` and no `rounds`. A draft that was saved on an earlier version than the one on the phones now comes back with the questions of now, `outdated: true`, and in `droppedKeys` the answers whose question is gone: show it to the technician before it is sent.

`review` is the same object as in the list. `keptFiles` holds the keys of the file answers that are on record but come back as `null` in `values`.

`meta.hasSignature` is true when a signature file was stored. `signatureUrl` is its address, or `null` when the phone can’t open it. The response does not include any `/uploads` path. A file-field value stored as `/uploads`, or as a URL outside the photo bucket, comes back as `null`. A bucket photo URL is returned as stored. `photos` lists that job’s bucket photos whose form name matches this form.

### `DELETE /forms/submissions/:id` — discard a draft

New. Takes a saved draft off the server for good. `:id` is the `submissionId` of `PUT /forms/:formId/draft` or `GET /forms?tab=DRAFT`. Call it when the technician discards a form that was saved as a draft before; answers that were never saved are only on the phone.

```json
{ "data": { "submissionId": "uuid", "discarded": true } }
```

`409 INVALID_STATE` when the form was sent already: it stays. `404` when there is no such draft: treat it as discarded.

### `POST /forms/submissions/:id/resubmit` — send a returned form again

`:id` is `submissionId`, also `reference.id` of a `FORM_RETURNED` notification. Idempotent. Only the person who filed it, and only while `review.state` is `RETURNED`; otherwise `409 INVALID_STATE`.

Open the form with `GET /forms/submissions/:id`: it has the earlier answers, the definition to show them with, and the reason. Then send **all** answers, not only the changed ones:

```json
{
  "values": { "site": "Wolfcamp 12-4H", "hazard": "H2S" },
  "signature": { "fileName": "signature.png", "mimeType": "image/png", "contentBase64": "<base64>" },
  "capturedAt": "2026-11-07T21:00:00.000Z",
  "lat": 32.78,
  "lng": -96.8,
  "clientRequestId": "uuid"
}
```

- Files: a file answer that is `null` or left out keeps the earlier file (the ones in `keptFiles`). A new FileInput object replaces it. `""` removes it.
- `signature` is optional. Without one the earlier signature stays.
- The answers are checked against the form as it was when it was first filled in, with the same `400 VALIDATION_ERROR` as a first submission.

```json
{
  "data": {
    "submissionId": "uuid",
    "code": "SFS-M-…",
    "status": "SUBMITTED",
    "formVersion": "V1.0",
    "resubmissionCode": "SFS-M-…-R1",
    "review": { "state": "WAITING", "round": 2, "reason": null, "decidedAt": null, "decidedBy": null }
  }
}
```

The `FORM_RETURNED` notification is resolved. As with a first submission, the job can complete in the same call. The office can return the form again; that is a new notification.

The two routes below are the same thing for a phone that has not moved to `FORM_RETURNED` yet. New work should use this one.

### `GET /forms/corrections`

The forms this employee filed that the office returned and that were not sent again yet. `submittedAt` is when the form was first sent, `returnedBy` who in the office asks for the correction.

```json
{
  "data": {
    "items": [
      {
        "id": "the submissionId",
        "code": "SFS-M-…",
        "formTitle": "Job Safety Analysis",
        "workOrderId": "uuid",
        "customerName": "Acme",
        "issueFlagged": "Name the hazard",
        "instruction": "Correct the form and send it again.",
        "status": "OPEN",
        "createdAt": "2026-11-07T18:00:00.000Z",
        "submissionId": "uuid",
        "formId": "uuid",
        "round": 1,
        "workOrderCode": "WO-100",
        "submittedAt": "2026-11-07T18:00:00.000Z",
        "submittedBy": "Ada Lovelace",
        "returnedBy": "Grace Hopper",
        "sectionsToCorrect": [{ "key": "hazards", "title": "Hazards" }],
        "values": { "site": "Wolfcamp 12-4H", "hazard": "" },
        "keptFiles": ["sitePhoto"],
        "draft": { "values": { "hazard": "H2S" }, "keptFiles": [], "note": null, "savedAt": "2026-11-07T21:00:00.000Z" }
      }
    ]
  }
}
```

`issueFlagged` is the office's reason. `status` is `OPEN` the first time a form is returned and `NEEDS_INFO` when it was returned again. `values` and `keptFiles` are the same as in `GET /forms/submissions/:id`.

`sectionsToCorrect` is empty when the office wrote only a reason. `draft` is `null` until a correction is saved.

### `PUT /forms/corrections/:id/draft` — save a correction

New. "Save draft" on the correction screen. Idempotent. Send every answer changed so far, not only the new ones; nothing has to be complete. The office does not see it, and the form stays returned. It comes back as `draft` in `GET /forms/corrections` and is gone once the form is sent again. Do not use `PUT /forms/:formId/draft` for a returned form: that starts a new form.

```json
{ "values": { "hazard": "H2S" }, "note": "optional, max 500", "clientRequestId": "uuid" }
```

```json
{ "data": { "id": "uuid", "status": "DRAFT", "savedAt": "2026-11-07T21:00:00.000Z" } }
```

`409 INVALID_STATE` when the office is not waiting for a correction.

### `POST /forms/corrections/:id/resubmit`

Idempotent. `:id` is the `id` of the list. Only while the form is returned; otherwise `409 INVALID_STATE`.

```json
{
  "values": { "hazard": "H2S" },
  "note": "optional, max 500; the office reads it",
  "signature": { "fileName": "signature.png", "mimeType": "image/png", "contentBase64": "<base64>" },
  "capturedAt": "2026-11-07T21:00:00.000Z",
  "lat": 32.78,
  "lng": -96.8,
  "deviceId": "optional",
  "clientRequestId": "uuid"
}
```

Answers that are left out stay as they were, and so does the signature: a saved `draft` is not added by itself, so send its answers. The result is checked against the form like a first submission, so this can now answer `400 VALIDATION_ERROR` with the fields that need attention.

```json
{ "data": { "id": "uuid", "code": "SFS-M-…", "resubmissionCode": "SFS-M-…-R1", "workOrderCode": "WO-100", "status": "RESUBMITTED", "submittedAt": "2026-11-07T21:10:00.000Z", "review": { "state": "WAITING", "round": 2, "reason": null, "decidedAt": null, "decidedBy": null } } }
```

### `POST /additional-form-requests`

Scope change: ask admin to add a form that was not on the job. Idempotent.

```json
{
  "workOrderId": "required uuid",
  "formId": "the form’s id or code from GET /forms",
  "formType": "free text, max 150, for a form that is not in the list",
  "reason": "required, max 300",
  "scopeChangeDescription": "required, max 500",
  "urgency": "HIGH",
  "photo": { "fileName": "scope.jpg", "mimeType": "image/jpeg", "contentBase64": "<base64>" },
  "clientRequestId": "uuid"
}
```

`urgency`: `LOW` | `MEDIUM` | `HIGH` | `HIGH_WORK_STOPPED`. Send `formId` or `formType`. When both are sent, `formId` wins; an unknown one is `404`. `formRequested` is the name the office sees. `HIGH_WORK_STOPPED` reads back as `urgency: "HIGH"` with `workStopped: true`. `photo` also takes a document, such as a PDF.

Refused:

- `404 NOT_FOUND`: the job is not this technician's: not assigned (or declined, cancelled, reassigned), and no time of theirs on it.
- `409 JOB_OVER`: the job is finished.
- `409 ALREADY_REQUESTED`: this technician already asked for this form on this job, and it is not decided. `error.details.requestId` opens that request.
- `409 FORM_ALREADY_REQUIRED`: the job already needs this form. `error.details` is `{ "formId", "state" }`: open the form instead.

```json
{ "data": { "id": "uuid", "code": "AFR-M-…", "formRequested": "Job Safety Analysis", "status": "PENDING" } }
```

### `GET /additional-form-requests`

```json
{
  "data": {
    "items": [
      {
        "id": "uuid",
        "code": "AFR-M-…",
        "workOrderId": "uuid",
        "workOrderCode": "WO-000123",
        "formRequested": "Confined space",
        "urgency": "HIGH",
        "workStopped": false,
        "status": "PENDING",
        "createdAt": "2026-11-07T18:00:00.000Z"
      }
    ]
  }
}
```

### `GET /additional-form-requests/:id`

Everything the status, approved, denied, more info and new form screens show.

```json
{
  "data": {
    "id": "uuid", "code": "AFR-M-…", "formRequested": "Confined Space Permit", "urgency": "HIGH", "workStopped": true, "status": "FORM_ADDED", "createdAt": "2026-11-07T18:00:00.000Z",
    "assignmentId": "uuid", "workOrderId": "uuid", "workOrderCode": "WO-000123", "customer": "Atlas Energy Services", "location": "Pad 14", "jobType": "ROUTINE MAINTENANCE",
    "requestReason": "Confined space entry required", "scopeChangeDescription": "Customer added a vessel", "reason": "Customer added a vessel", "reviewer": "G. HOPPER",
    "attachments": [{ "kind": "PHOTO", "url": "https://…/scope.jpg", "at": "2026-11-07T18:00:00.000Z" }],
    "questions": [{ "text": "Which vessel?", "by": "G. HOPPER", "at": "2026-11-07T18:10:00.000Z", "answer": { "text": "The west one", "at": "2026-11-07T18:20:00.000Z", "attachmentUrl": null } }],
    "decision": { "result": "APPROVED", "by": "G. HOPPER", "at": "2026-11-07T18:30:00.000Z", "note": null },
    "steps": [
      { "key": "SUBMITTED", "state": "DONE", "at": "2026-11-07T18:00:00.000Z" },
      { "key": "RECEIVED", "state": "DONE", "at": "2026-11-07T18:00:00.000Z" },
      { "key": "REVIEW", "state": "DONE", "at": "2026-11-07T18:30:00.000Z" },
      { "key": "FORM_ADDED", "state": "DONE", "at": "2026-11-07T18:30:00.000Z" }
    ],
    "timeline": [{ "when": "2026-11-07T18:00:00.000Z", "text": "Requested by Ada Lovelace — WORK STOPPED: Confined space entry required" }],
    "newFormAvailable": true,
    "form": { "formId": "uuid", "title": "Confined Space Permit", "required": true, "stage": "BEFORE_WORK", "blocksWork": true, "state": "NOT_FILED" },
    "jobForms": { "required": 5, "submitted": 4 }
  }
}
```

- `status`: `PENDING` | `NEEDS_INFO` | `FORM_ADDED` | `DENIED` (`APPROVED` only on old requests: treat it as `FORM_ADDED`).
- `steps`: the progress on the status screen. `state`: `DONE` | `CURRENT` | `NEXT`. A denied request has no `FORM_ADDED` step. `RECEIVED` has the time of `SUBMITTED`: the office has the request as soon as the server has it.
- `questions`: the last one without `answer` is what the office waits for.
- `decision`: `null` until the office decides. `note` is the reason of a denial, or the optional note of an approval.
- `newFormAvailable` is true when the form is on the job. `form` is then the form the office added, which can be another one than was asked for, with `stage` (`BEFORE_WORK` | `BEFORE_CLOSEOUT`) and `state` (`NOT_FILED` | `FILED` | `RETURNED` | `APPROVED`). Before that, `form` is the published form the technician picked, or `null`.
- `blocksWork`: the form is due before the work and is not in yet. Show "Yes, blocks work".
- `jobForms`: all required forms of the job, for "4 of 5 complete".
- `assignmentId` opens the job with `GET /jobs/:id`.
- `reason` is the same text as `scopeChangeDescription` and stays for older apps. `reviewer` is `"UNASSIGNED"` until someone acts on it.

### `POST /additional-form-requests/:id/respond`

Idempotent. Only when status is `NEEDS_INFO`. Otherwise `400 INVALID_STATE`.

```json
{
  "message": "required, max 500",
  "attachment": { "fileName": "reply.jpg", "mimeType": "image/jpeg", "contentBase64": "<base64>" },
  "clientRequestId": "uuid"
}
```

```json
{ "data": { "id": "uuid", "status": "PENDING" } }
```

---

## 7. Timesheet, edits, time off

Bearer required.

### `GET /pay-cycles`

Up to 12 most recent cycles, newest first.

```json
{
  "data": {
    "items": [
      { "id": "uuid", "label": "Nov 1–14", "code": "2026-22", "startDate": "2026-11-01", "endDate": "2026-11-14", "status": "OPEN", "state": "OPEN" }
    ]
  }
}
```

Show `state`: `OPEN` | `ENDED` (over, not locked yet) | `LOCKED` | `PAID` | `UPCOMING`. `status` is the stored value and can lag behind.

### `GET /timesheet`

Query, all optional:

| Param | Effect |
|---|---|
| `range=CURRENT_WEEK` | Sunday–Saturday containing today, like the pay weeks. This is the default |
| `range=PREVIOUS_DAY` | Yesterday only |
| `range=LAST_WEEK` | The Sunday–Saturday before the current week |
| `from` + `to` | Explicit calendar dates. Used when both are set. Wins over `range` |

```json
{
  "data": {
    "from": "2026-11-01",
    "to": "2026-11-07",
    "totals": {
      "regularHours": 40,
      "overtimeHours": 2,
      "nonBillableHours": 1,
      "sickHours": 0,
      "ptoHours": 8,
      "totalHours": 43
    },
    "payCycle": {
      "id": "uuid", "code": "2026-22", "startDate": "2026-11-01", "endDate": "2026-11-14", "state": "OPEN",
      "totals": { "regularHours": 40, "overtimeHours": 2, "nonBillableHours": 1, "sickHours": 0, "ptoHours": 8, "totalHours": 43 },
      "weeks": [{ "week": 1, "from": "2026-11-01", "to": "2026-11-07", "hours": 43 }, { "week": 2, "from": "2026-11-08", "to": "2026-11-14", "hours": 0 }],
      "days": [{ "date": "2026-11-01", "hours": 0 }, { "date": "2026-11-02", "hours": 8.5 }]
    },
    "openEditRequests": { "count": 1, "items": [{ "id": "uuid", "timeEntryId": "uuid", "workDate": "2026-11-07", "status": "PENDING" }] },
    "timeZone": "America/Chicago",
    "items": [
      {
        "id": "uuid",
        "workDate": "2026-11-07",
        "clockIn": "07:05",
        "clockOut": "17:00",
        "clockInAt": "2026-11-07T13:05:00.000Z",
        "clockOutAt": "2026-11-07T23:00:00.000Z",
        "inProgress": false,
        "hours": 8.5,
        "category": "REGULAR",
        "billable": true,
        "nonBillableReason": null,
        "title": "Tubing inspection",
        "workOrderCode": "WO-100",
        "customerName": "Acme",
        "status": "PENDING",
        "locked": false,
        "gpsFlagged": false,
        "editRequestStatus": null,
        "editRequestId": null
      }
    ]
  }
}
```

`payCycle` is the pay cycle that holds `from`, whatever part of it the range shows; `days` has every day of it (use the seven of the shown week for the bars). It is `null` when no cycle is set up for that day. `openEditRequests` is for the “edit request pending” banner. `editRequestId` opens `GET /time-edit-requests/:id`.

`regularHours` includes `REGULAR` and `ON_JOB_TRAINING`. `sickHours` and `ptoHours` are approved time off (its days inside the range), not timesheet rows, and are not in `totalHours`. `inProgress` is true while the shift is open: show “IN PROGRESS” for it. `editRequestStatus` is `PENDING` or `NEEDS_CLARIFICATION` when an edit is open, otherwise `null`. `clockOut` is `null` while the shift is open.

Entry `status` values you will see: `PENDING`, `APPROVED`, `REJECTED`, `MISSING_CO`, `LOCKED`.

### `GET /timesheet/entries/:id`

```json
{
  "data": {
    "id": "uuid",
    "workDate": "2026-11-07",
    "clockIn": "07:05",
    "clockOut": "17:00",
    "clockInAt": "2026-11-07T13:05:00.000Z",
    "clockOutAt": "2026-11-07T23:00:00.000Z",
    "timeZone": "America/Chicago",
    "inProgress": false,
    "title": "Tubing inspection",
    "category": "REGULAR",
    "status": "PENDING",
    "locked": false,
    "workOrderCode": "WO-100",
    "customerName": "Acme",
    "jobLocation": "Well 4",
    "jobCounty": "Loving",
    "jobState": "TX",
    "submittedAt": "2026-11-07T23:00:00.000Z",
    "approvedAt": null,
    "approvedBy": null,
    "editRequest": null,
    "hours": 8.5,
    "billableMinutes": 510,
    "billableBreakdown": [{ "category": "REGULAR", "minutes": 450 }, { "category": "TRAVEL", "minutes": 60 }],
    "nonBillableMinutes": 0,
    "nonBillableReason": null,
    "gpsRecord": {
      "flagged": false,
      "label": "CLEAR",
      "clockIn": { "lat": 32.78, "lng": -96.8, "distanceMi": 0.2, "onSite": true },
      "clockOut": { "lat": 32.78, "lng": -96.8, "distanceMi": 0.2, "onSite": true },
      "job": { "lat": 32.79, "lng": -96.81 },
      "travelHours": 1,
      "travelMinutes": 60,
      "travelDistanceMi": 8.1,
      "trackingActive": true
    },
    "pauses": [
      { "id": "uuid", "reason": "BREAK", "note": "Lunch", "startedAt": "2026-11-07T16:00:00.000Z", "endedAt": "2026-11-07T16:30:00.000Z", "minutes": 30 }
    ],
    "activity": [{ "at": "2026-11-07T13:05:00.000Z", "what": "Clocked in (mobile)", "actor": "Ada Lovelace" }],
    "notes": [{ "id": "n-1", "text": "Waited on crane", "at": "2026-11-07T18:00:00.000Z", "by": "EMPLOYEE" }]
  }
}
```

GPS points are `null` when they were not captured. `onSite` is `null` when the job has no position on file. `submittedAt` is the clock-out. `approvedAt` / `approvedBy` are filled once the office approved the entry. `editRequest` is the newest correction request of the entry, `{ "id", "status" }`. Notes are newest first; `by` is `EMPLOYEE`, or `OFFICE` for what the office asked or added. The office's private note is not in this list.

`travelDistanceMi` is a straight line from the saved home pin to the job, or `null` without both points; it is not miles driven. `travelMinutes` is `null` until the office enters travel time. `trackingActive` is true when every clock event so far had a position. The app sends no trail between them. `activity` is oldest first; `actor` is `null` on office events from before names were kept.

### `POST /timesheet/entries/:id/notes`

Idempotent. Adds a note and keeps the earlier ones. Use this for the notes history.

```json
{ "text": "Waited on crane", "clientRequestId": "uuid" }
```

```json
{ "data": { "id": "n-…", "text": "Waited on crane", "at": "2026-11-07T18:00:00.000Z", "by": "EMPLOYEE" } }
```

Required, max 500 characters.

### `PUT /timesheet/entries/:id/notes`

Replaces the one note this route saved. Send `""` to clear it. Clock-in, clock-out and added notes stay.

```json
{ "notes": "Waited on crane" }
```

```json
{ "data": { "saved": true } }
```

Max 500 characters.

### `GET /timesheet/edit-reasons`

Load this for the correction picker. Send `code` back, not the label.

```json
{
  "data": {
    "items": [
      { "code": "FORGOT_CLOCK_IN", "label": "Forgot to clock in" },
      { "code": "FORGOT_CLOCK_OUT", "label": "Forgot to clock out" },
      { "code": "WRONG_JOB", "label": "Clocked in to wrong job" },
      { "code": "GPS_ISSUE", "label": "GPS or connectivity issue" },
      { "code": "DEVICE_ISSUE", "label": "Device problem" },
      { "code": "OTHER", "label": "Other" }
    ]
  }
}
```

### `POST /time-edit-requests/preview`

For the confirm screen. Saves nothing. Send only these fields:

```json
{ "timeEntryId": "uuid", "requestedClockIn": "07:00", "requestedClockOut": "17:30" }
```

```json
{
  "data": {
    "original": { "clockIn": "07:05", "clockOut": "17:00", "hours": 9.42 },
    "requested": { "clockIn": "07:00", "clockOut": "17:30", "hours": 10 },
    "deltaHours": 0.58,
    "deltaLabel": "+0.58h"
  }
}
```

Hours are without breaks and pauses. `requested.hours` is `null` while the shift has no clock-out.

### `POST /time-edit-requests`

Idempotent. Does not change the timesheet. HR approves it.

```json
{
  "timeEntryId": "uuid",
  "requestedClockIn": "07:00",
  "requestedClockOut": "17:30",
  "reasonCode": "FORGOT_CLOCK_OUT",
  "notes": "optional, max 500",
  "clientRequestId": "uuid"
}
```

Times are `HH:mm`, max 5 characters. At least one of `requestedClockIn` or `requestedClockOut` is required. Omit a field to keep the original. `400 VALIDATION_ERROR` when a time is not `HH:mm`, when nothing changes, or when the time has not come yet.

`423 ENTRY_LOCKED` when the entry is locked or its status is `LOCKED`. `409 EDIT_ALREADY_PENDING` when a `PENDING` or `NEEDS_CLARIFICATION` request already exists.

```json
{ "data": { "id": "uuid", "status": "PENDING" } }
```

### `GET /time-edit-requests`

```json
{
  "data": {
    "items": [
      {
        "id": "uuid",
        "timeEntryId": "uuid",
        "timeEntryCode": "TE-000421",
        "workDate": "2026-11-07",
        "status": "NEEDS_CLARIFICATION",
        "workOrderCode": "WO-100",
        "customerName": "Acme",
        "title": "Tubing inspection",
        "originalClockIn": "07:05",
        "originalClockOut": "17:00",
        "originalHours": 9.42,
        "requestedClockIn": "07:00",
        "requestedClockOut": null,
        "requestedHours": 9.5,
        "timeZone": "America/Chicago",
        "deltaLabel": "+0.08h",
        "reason": "Forgot to clock in: radio was dead",
        "gpsStatus": "VERIFIED",
        "adminNote": "What time did you arrive?",
        "needsClarification": true,
        "question": { "at": "2026-11-07T20:00:00.000Z", "from": "OFFICE", "name": "Mike Johnson", "text": "What time did you arrive?" },
        "messages": [{ "at": "2026-11-07T20:00:00.000Z", "from": "OFFICE", "name": "Mike Johnson", "text": "What time did you arrive?" }],
        "decision": null,
        "reviewerName": "Mike Johnson",
        "createdAt": "2026-11-07T19:00:00.000Z"
      }
    ]
  }
}
```

`status`: `PENDING` | `NEEDS_CLARIFICATION` | `APPROVED` | `REJECTED`. `needsClarification` is true only for `NEEDS_CLARIFICATION`. Show the reply action in that state.

- `messages`: questions (`OFFICE`) and your answers (`EMPLOYEE`, with `attachmentUrl` and `attachmentName` when a file was sent), oldest first. `question` is the one still to answer.
- `decision`: `{ "status": "APPROVED" | "REJECTED", "at", "by", "note" }` once decided.
- `adminNote`: the last thing the office wrote to the technician (the note of the decision, else the question). The office's own notes are never sent.
- `gpsStatus`: `VERIFIED` | `FLAGGED` | `NO_GPS`.
- `reviewerName`: the technician's supervisor, `null` when none is set.

### `GET /time-edit-requests/:id`

The same fields as one item of the list, plus `timeline`, oldest first:

```json
[
  { "at": "2026-11-07T19:00:00.000Z", "event": "SUBMITTED", "by": "Ada Lovelace" },
  { "at": "2026-11-07T20:00:00.000Z", "event": "QUESTION", "by": "Mike Johnson" },
  { "at": null, "event": "WAITING_FOR_YOU", "by": null }
]
```

`event`: `SUBMITTED` | `QUESTION` | `REPLY`, and last `PENDING_REVIEW` | `WAITING_FOR_YOU` | `APPROVED` | `REJECTED`. A notification with `reference.type` `EDIT_REQUEST` opens this with `reference.id`.

### `POST /time-edit-requests/:id/respond`

Idempotent. Only when status is `NEEDS_CLARIFICATION`. Otherwise `409 INVALID_STATE`. Moves the request back to `PENDING`.

```json
{
  "message": "required, max 500",
  "attachment": { "fileName": "reply.jpg", "mimeType": "image/jpeg", "contentBase64": "<base64>" },
  "clientRequestId": "uuid"
}
```

```json
{ "data": { "id": "uuid", "status": "PENDING" } }
```

### `GET /time-off/balances`

```json
{
  "data": {
    "PTO": { "balance": 40, "annual": 80, "used": 24, "scheduled": 16 },
    "SICK": { "balance": 16, "annual": 40, "used": 8 },
    "HOLIDAY": { "balance": 8, "observed": 8, "taken": 0 }
  }
}
```

Hours. `UNPAID` has no balance.

### `GET /time-off`

```json
{
  "data": {
    "items": [
      {
        "id": "uuid",
        "type": "PTO",
        "status": "PENDING",
        "startDate": "2026-11-20",
        "endDate": "2026-11-21",
        "dayCount": 2,
        "hoursRequested": 16,
        "partialDay": false,
        "partDayDetail": null,
        "balanceAfter": 24,
        "reason": "Family",
        "signatureUrl": "https://…/signature.png",
        "adminNote": null,
        "decidedAt": null,
        "decidedBy": null,
        "requestedAt": "2026-11-07T19:00:00.000Z"
      }
    ]
  }
}
```

`type`: `PTO` | `SICK` | `HOLIDAY` | `UNPAID` | `BEREAVEMENT`. The create route only accepts `PTO`, `SICK`, `HOLIDAY`, `UNPAID`.

`status`: `PENDING` | `APPROVED` | `DENIED`. `adminNote` is the note of the decision, for a denied request the reason. `balanceAfter` is `null` when no balance is on file.

### `GET /time-off/:id`

The same fields as one item, plus `timeline`: `SUBMITTED`, then `PENDING_APPROVAL` | `APPROVED` | `DENIED` (`at`, `event`, `by`). A cancelled request is `404`.

### `POST /time-off/preview`

Does not create a request. Use it to drive the confirm screen.

```json
{
  "type": "PTO",
  "startAt": "2026-11-20",
  "endAt": "2026-11-21",
  "partialDay": true,
  "startTime": "07:00",
  "endTime": "11:00"
}
```

`startAt` / `endAt` are ISO dates (or full timestamps; only the calendar date is used). End before start → `400`. A full day is 8 hours. A partial day uses `startTime` and `endTime` (`HH:mm`, the end after the start), else `partialHours` (0.5–24), else 4. The office sees the times as “07:00 to 11:00”. `UNPAID` has no balance, so `balanceBefore` and `balanceAfter` are `null` and `sufficient` is true.

```json
{
  "data": {
    "dayCount": 2,
    "hoursRequested": 16,
    "balanceBefore": 40,
    "balanceAfter": 24,
    "sufficient": true
  }
}
```

### `POST /time-off`

Idempotent. Same body as preview, plus:

```json
{
  "type": "PTO",
  "startAt": "2026-11-20",
  "endAt": "2026-11-21",
  "partialDay": false,
  "reason": "optional, max 500",
  "signature": { "fileName": "signature.png", "mimeType": "image/png", "contentBase64": "<base64>" },
  "clientRequestId": "uuid"
}
```

`422 INSUFFICIENT_BALANCE` when `balanceAfter` would be negative. Unpaid time skips that check.

```json
{ "data": { "id": "uuid", "status": "PENDING" } }
```

### `POST /time-off/:id/cancel`

No body. Only `PENDING` requests. Otherwise `409 INVALID_STATE`.

```json
{ "data": { "id": "uuid", "cancelled": true } }
```

The row is archived and drops off `GET /time-off`.

---

## 8. Notifications

Bearer required. Every notification is also pushed to the phone through Firebase (see Push below). Register the device (section 3), and still call `GET /notifications` or `GET /notifications/unread-count` when the app foregrounds.

A notification is saved at the moment the office decides something, together with the decision. Reading the list creates nothing. Each decision gives one notification: a second return or a second hold is a new one, the same button pressed twice is not. People are not told about their own actions.

**Types you do not know.** More types will come. Every notification has a plain `title` and `body` that make sense alone. For an unknown `type`, or an unknown `reference.type`, show those two and open nothing. Do not hide the row and do not fail on it.

**Switching off.** `PATCH /me/settings` with `notificationsEnabled: false` only silences: nothing is pushed. The notification is still saved, listed and counted. If the app shows its own alert or sound after a poll, it should check `settings.notificationsEnabled` from `GET /me` first.

### Push

The server sends through Firebase Cloud Messaging, normally within 10 seconds.

- `pushToken` must be the **FCM registration token**, on iOS too (`getToken()` of Firebase Messaging, for example `@react-native-firebase/messaging`). An `ExponentPushToken[...]` or a raw APNs token does not work.
- Call `POST /devices` after login, when the user allows or blocks notifications (`pushEnabled`), and every time Firebase gives a new token (`onTokenRefresh`).
- iOS: upload the APNs key in the Firebase project. Android 13 and later: ask for the notification permission.
- The phone shows `notification.title` and `notification.body` itself when the app is closed or in the background. In the foreground the app gets the message and decides what to show.

`data` has only text values. `reference` is JSON text, and is left out when there is nothing to open:

```json
{ "notificationId": "uuid", "type": "NEW_JOB_ASSIGNED", "reference": "{\"type\":\"JOB\",\"id\":\"assignment-uuid\"}" }
```

On a tap, open `reference` as from the list and call `POST /notifications/:id/read`. Not pushed: notifications already read or settled, and those more than an hour old. Push can be missed, so the list stays the source of truth.

### Types

| `type` | User should |
|---|---|
| `NEW_JOB_ASSIGNED` | Open the job (`reference.id` is the assignment id) and accept or decline |
| `JOB_REASSIGNED` | Informational. The job was given to someone else |
| `JOB_REMOVED` | Informational. Taken off the job, and nobody else was put on it by this step |
| `JOB_RESCHEDULED` | Informational. The date, the hours, the customer or the site changed; `body` says what, with the old and the new date when the job moved. Reload the job |
| `JOB_ON_HOLD` | Informational. `body` gives the reason. Accepting and clocking in are refused until it is released |
| `JOB_RELEASED` | Informational. The job is no longer on hold |
| `JOB_CANCELLED` | Informational. `body` gives the reason |
| `GPS_FLAG_NEEDS_EXPLANATION` | Open the GPS flag and submit an explanation. Also sent when the office asks a question about the flag; `body` has the question |
| `GPS_FLAG_ACCEPTED` | Informational |
| `GPS_FLAG_REJECTED` | Informational. `body` may contain the reason |
| `TIME_CORRECTION_NEEDS_INFO` | Reply on the edit request. `body` has the question |
| `TIME_CORRECTION_APPROVED` | Informational |
| `TIME_CORRECTION_REJECTED` | Informational. `body` may contain the admin note |
| `TIME_ENTRY_APPROVED` | Informational. Several entries approved in one step give one notification: `reference` is then `null` and `body` has the number, the dates and the hours |
| `TIME_ENTRY_REJECTED` | Informational. `body` has the reason |
| `TIME_ENTRY_CHANGED` | Informational. The office changed the hours or the clock times; `body` has the old and the new ones and the reason, if one was given. Reload the entry |
| `TIME_ENTRY_NEEDS_CORRECTION` | Open the entry and send `POST /time-edit-requests` or `POST /timesheet/entries/:id/notes`. Either one closes the notification. `body` has the reason |
| `TIME_ENTRY_QUESTION` | The office asks about one entry; `body` has the question. Answer the same two ways |
| `OFFICE_QUESTION` | Informational. A question or reminder from the office that is not about one entry; `reference` is `null` |
| `TIME_OFF_APPROVED` | Informational. `reference.id` is the time-off request id |
| `TIME_OFF_DENIED` | Informational. `body` contains the reason |
| `FORM_CORRECTION_REQUESTED`, `FORM_CORRECTION_REJECTED` | No longer sent; `FORM_RETURNED` takes their place. An older one can still be in the list |
| `FORM_RETURNED` | The office returned a form; `body` has the reason. Open it and send it again (section 6). `reference.id` is the `submissionId` |
| `FORM_APPROVED` | Informational |
| `ADDITIONAL_FORM_NEEDS_INFO` | Reply on the scope-change request |
| `ADDITIONAL_FORM_APPROVED` | The form is available on the job. `body` names it: the office may add another form than the one asked for. `form` of `GET /additional-form-requests/:id` opens it |
| `ADDITIONAL_FORM_DENIED` | Informational |
| `SALES_TICKET_NEEDS_CORRECTION` | `PUT` the sales ticket. `reference.id` is the ticket id. The jobs route still needs the assignment id |
| `SALES_TICKET_APPROVED` | Informational |
| `SALES_TICKET_RATE_ADJUSTED` | Informational. The office put a correction or discount on the ticket, or took one off (before: it changed the hourly rate). `GET` the sales ticket for the lines |
| `CLOSEOUT_NEEDS_REVIEW` | The closeout came back; `body` has the reason. Open it and send it again. `reference.id` is the **work order id** |
| `CLOSEOUT_ACCEPTED` | Informational |
| `CLOSEOUT_HELD` | Informational. The office has not decided yet; nothing to send. `body` has the reason |
| `MESSAGE_ANSWERED` | Informational. The office answered a message, a call for help or a check-in; `body` has the answer. `GET /supervisor/messages` has all of them |
| `MESSAGE_DONE` | Informational. The office marked a message or a call for help as done; `body` has the note, if any |
| `HOME_LOCATION_APPROVED` | Informational. The new home location is in use. Reload `GET /me` |
| `HOME_LOCATION_REJECTED` | Informational. `body` has the reason |
| `LOCATION_ACCESS_APPROVED` | Allow location for the app in the phone's settings |
| `LOCATION_ACCESS_DENIED` | Informational. `body` has the reason |
| `OFFLINE_SYNC_FAILED` | Something the server recorded as a failed sync |

`reference` is `{ "type": "JOB" | "GPS_FLAG" | "TIME_ENTRY" | "EDIT_REQUEST" | "FORM" | "FORM_CORRECTION" | "ADDITIONAL_FORM_REQUEST" | "SALES_TICKET" | "CLOSEOUT" | "TIME_OFF" | "MESSAGE" | "HOME_LOCATION_REQUEST" | "LOCATION_ACCESS_REQUEST", "id": "uuid" }`, or `null` when there is nothing left to open (for example a job that no longer has your name on it). For `TIME_ENTRY`, `id` is the timesheet entry id: `GET /timesheet/entries/:id`. `SALES_TICKET` and `CLOSEOUT` also carry `workOrderId` and `assignmentId`; use `assignmentId` for the jobs routes. `FORM` carries `formId`, `workOrderId` and `assignmentId`; the last two are `null` for a form without a job. `MESSAGE` carries `workOrderId` and `assignmentId`, both `null` for a message without a job.

### `GET /notifications?tab=ALL&page=1&pageSize=25`

`tab`: `ALL` (default) | `UNREAD` | `ACTION_REQUIRED` | `RESOLVED`.

```json
{
  "data": {
    "items": [
      {
        "id": "uuid",
        "type": "NEW_JOB_ASSIGNED",
        "title": "New job assigned",
        "body": "WO-100 needs your response.",
        "actionLabel": "Respond",
        "reference": { "type": "JOB", "id": "assignment-uuid" },
        "requiresAction": true,
        "resolved": false,
        "read": false,
        "createdAt": "2026-11-07T14:00:00.000Z"
      }
    ],
    "page": 1,
    "pageSize": 25,
    "total": 1,
    "unreadCount": 1
  }
}
```

`actionLabel` is `null` on informational items. `resolved` is true when the underlying action is done (answered, sent again, or no longer needed), or when an informational item has been marked read.

### `GET /notifications/unread-count`

```json
{ "data": { "unreadCount": 3, "actionRequiredCount": 1 } }
```

Use `actionRequiredCount` for the home-screen attention badge. `GET /home` also returns `attentionCount` and `unreadNotifications`.

### `POST /notifications/:id/read`

No body.

```json
{ "data": { "id": "uuid", "read": true } }
```

### `POST /notifications/read-all`

No body.

```json
{ "data": { "updated": 3 } }
```

`updated` is how many rows changed from unread to read.

---

## 9. Suggested call order

1. `POST /auth/otp/request` → user enters the code → `POST /auth/otp/verify` with `purpose: "LOGIN"`.
2. Store `accessToken`. Send it on every later call.
3. `POST /devices` with the install id and push token.
4. `GET /me` and `GET /home` to paint the shell.
5. Poll `GET /notifications/unread-count` on foreground.
6. Before the token’s `expiresAt`, `POST /auth/refresh` and replace the stored token.
7. On logout, `POST /auth/logout` with `deviceId`, then delete the token locally.

Offline clock actions go into a local queue and flush with `POST /clock/sync` in chronological order. Do not also call the live clock route for an event you have queued. When the queue has been sent, call `POST /sync/report` with what is left.

---

## 10. Fleet — same records as the admin portal

These routes call the admin fleet services. A row created or changed here is the row Fleet → Assets, Inspections, Calibration, Repair Requests, and Trucks already list. Paths are under `/mobile/v1/fleet`. The signed-in employee is the inspector and the checkout holder. Inspection `source` is always `MOBILE_APP`.

| Method | Path | What the admin portal shows |
|---|---|---|
| `GET` | `/fleet/truck` | The truck assigned on the employee record |
| `GET` | `/fleet/assets` | Assets on that truck, plus assets checked out to this employee. An asset that is missing or not confirmed also has `markedOn` (the day it was reported, or last seen) and `lastSeenBy` |
| `GET` | `/fleet/assets/:code` | Asset detail |
| `POST` | `/fleet/assets/:code/checkout` | Asset status becomes Checked Out |
| `POST` | `/fleet/assets/:code/check-in` | Holder is cleared |
| `POST` | `/fleet/assets/:code/missing` | A row on Assets, tab Missing or not confirmed |
| `GET` | `/fleet/inspections` | Inspections for the assigned truck |
| `GET` | `/fleet/inspections/form-options` | Assets, checklists, and types for a new record |
| `POST` | `/fleet/inspections` | A new inspection. Body matches the admin create-record fields (`assetCode`, `inspectedAt`, `type`, `checklistItems`). Send new photos as `photos`: an array of FileInput. `photoUrls` is only for paths the server already stored. `inspectorName` and `source` are set by the server |
| `GET` | `/fleet/inspections/:id` | Inspection detail |
| `GET` | `/fleet/calibration` | Calibration rows whose truck matches the employee’s `assignedTruck`. No truck assigned returns `items: []`. The list is not the whole fleet |
| `POST` | `/fleet/calibration` | A new calibration row. Body: `assetCode`, optional `result` (`PASS`, `PASS_WITH_ADJUSTMENT`, `FAILED`, `NOT_DONE`), `lastCalAt`, `frequencyDays`, `calType`, `lot`, `notes`. Technician and parent truck are taken from the signed-in employee |
| `GET` | `/fleet/calibration/:id` | Calibration detail |
| `GET` | `/fleet/repairs` | Repair requests for the assigned truck |
| `POST` | `/fleet/repairs` | A new repair request. Body: `assetCode`, `issue`, optional `priority` (`URGENT`, `HIGH`, `MEDIUM`, `LOW`) and `notes`. Reported by the signed-in employee, filed on the assigned truck |
| `GET` | `/fleet/repairs/:id` | Repair detail |
| `POST` | `/fleet/assets/:code/move` | Moves the asset. Body: `to` (a truck or location name the portal already has) and `reason`. The movement log and truck readiness update |
| `POST` | `/fleet/assets/:code/notes` | Adds a note. Body: `text`. It shows on the asset Notes tab |

`POST /time-off` and time-off preview use the HR time-off service, so the request appears on the admin time-off list with the same balance. A time-edit request sets the employee open-edit flag the HR list reads. Clock-in, job accept/decline, and safety-form submissions already write the tables those admin screens list.
