# DHS data package: handoff summary (v7.11)

Seed data for the Dark Horse Safety dashboard, built from GoCanvas form exports, ADP payroll exports and the customer, item and asset master lists. Full detail is in `docs/README_FOR_DEVS.md`. The load rules are in `docs/DEV_LOAD_CHECKLIST.md`, and the client's confirmed requirements in `docs/CLIENT_REQUIREMENTS.md`. Release gate: `release_gate/gate_report.md` in the source project.

## What is inside

| Folder | Contents |
|---|---|
| `seeds/` | 16 seed files and their companions: CSV versions, the timesheet and name-map CSVs, and the per-seed summaries |
| `docs/` | `README_FOR_DEVS.md`, `CLIENT_REQUIREMENTS.md`, `DEV_LOAD_CHECKLIST.md`, `relationships_report.md` (connectivity test), `file_coverage_audit.md`, `field_depth_audit.md`, `customer_unresolved_names.csv` (400 typed customer names awaiting the client) |
| `media_index/` | `media_manifest.csv`, `media_links_by_record.csv`, `media_by_wo.json`, `media_by_seed_record.json`, `upload_list.csv`, `media_unmapped_summary.csv`, `MEDIA_README.md`, `media_verification_report.md` |
| `ledger/` | `record_ledger.csv` (one row per raw submission, 53,717 rows, 0 unaccounted), `record_ledger_by_form.csv` |

The photos themselves are **not** in this package: 225,331 files, 16.32 GB. `media_index/upload_list.csv` lists every file with its `storage_key`, byte size and `access_tier`.

## Counts

| Seed | Rows |
|---|---:|
| `dhs_seed.json` | 8,656 records (7,965 WOs) |
| `dhs_employee_payroll_seed.json` | 2,333 |
| `dhs_fleet_seed.json` | 900 assets |
| `dhs_locations_seed.json` | 4,105 |
| `dhs_safety_seed.json` | 39 incidents, 419 BBS observations, 24 audits |
| `dhs_jobsite_compliance_seed.json` | 3,467 air reports, 2,655 equipment inspections |
| `dhs_training_seed.json` | 10,925 people, 48,550 certifications |
| `dhs_timeoff_seed.json` | 645 |
| `dhs_timesheet_entries_seed.json` | 3,013 |
| `dhs_unmatched_time_corrections.json` | 1,593 |
| `dhs_person_name_map.json` | 11,016 names |
| `dhs_payroll_name_aliases.json` | 10 |
| `dhs_customer_name_aliases.json` | 25 applied, 10 ambiguous |
| `dhs_customer_pricing.json` | 2 price columns |

## Load order

1. **Payroll:** employees (from `dhs_employee_payroll_seed.json`), then the payroll checks, then the payroll aliases.
2. **Customers:** built from WO `customer_id`, the customer alias file and pricing.
3. Fleet assets.
4. **Work orders:** PK `submission_number`; load an empty `wo_number` as NULL. Then their child arrays.
5. Locations (surrogate `location_id`).
6. Fleet histories (surrogate row ids).
7. Safety, then job-site compliance.
8. Training, time-off and unmatched time corrections.
9. Timesheet entries: PK `entry_id`; FKs `wo_submission_number` and `employee_key`.
10. **Media:** `media_manifest` → `upload_list` → `media_links_by_record` → the ties, loaded as `(link_id, target_table, target_id, tie_method)`.

**Key rules:**
- Key raw records on `form_name` + `submission_number`. 40 submission numbers are shared across forms.
- Join person names through `dhs_person_name_map.csv` (payroll stores `LAST, FIRST`).
- Do not compare timesheet hours with `tech_week_hours`.

## Access tiers

| Tier | Data | Who |
|---|---|---|
| `standard` | 222,210 media files under `media/`; all non-payroll seeds | All signed-in DHS users, by module |
| `restricted` | 3,121 media files from sensitive forms, under `media-restricted/`. Never tied to a record. | Restricted-media role only |
| `restricted_payroll` | Every row of `dhs_timesheet_entries_seed.json` | Payroll / HR roles only |
| (role-based) | `dhs_employee_payroll_seed.json` and `payroll_summary` on WOs | Payroll / management roles only (`CLIENT_REQUIREMENTS.md` §3) |

Sign-in is Microsoft Entra ID (OpenID Connect), with roles taken from Entra groups and MFA through Microsoft Authenticator.

## Known gaps

- **Timesheets:** they exist only from Dec 2025. Most WOs have none.
- **Missing WOs:** WO numbers cited by fleet inspections (23 distinct), fleet rentals (9), air-quality reports (28) and equipment inspections (38) are not in the WO export.
- **Safety:** incidents and BBS observations carry no WO.
- **Customers:** 4,401 WOs have no `customer_id`; 400 typed customer names (2,308 WOs) are unresolved.
- **xlsx timesheet:** it holds first names only, so 140 entries have no employee.
- **No data source for these screens:** PTO balances, customer contact titles, HR profile beyond name / job title, inspection / calibration due dates, inventory.
- **Media:** 9,403 non-sensitive files are not tied to any record.

## Open client items

All of these are listed in `docs/CLIENT_REQUIREMENTS.md` §5.

- **DHS-4055:** an unknown asset, kept out of the register.
- **Customers:** Permian (3 candidate customers) and Diamondback (E&P vs Rattler).
- **Unresolved customer names:** 400 names on 2,308 WOs, listed in `docs/customer_unresolved_names.csv`. They include the Brigade variants (31 names, 1,020 WOs) and the Permian / Diamondback variants (17 names, 219 WOs). Also to confirm: the 8 medium-confidence customer alias pairs (72 WOs).
- **Payroll aliases:** 4 of the 10 aliases in `seeds/dhs_payroll_name_aliases.json` are medium-confidence and await confirmation. The 2 former low-confidence ones were confirmed on 2026-11-30.
- **Microsoft SSO setup questions:**
  - which Entra tenant, and who is its admin;
  - the number of users, and whether all of them have Microsoft accounts;
  - who owns the app registration;
  - the group → role mapping (e.g. admin, operations, HR / payroll, field, read-only);
  - the MFA policy.
- **Apple developer account:** needed for the iOS app.

## Seed hashes (SHA-256, first 16 characters)

| File | SHA-256 |
|---|---|
| dhs_seed.json | a610392815aec191 |
| dhs_seed_records.csv | bc553e28073af804 |
| dhs_employee_payroll_seed.json | 4471620a94266349 |
| dhs_fleet_seed.json | caf9616ba862228d |
| dhs_fleet_seed_records.csv | d120cf49b87ae072 |
| dhs_locations_seed.json | d29c6fa9ab05c0c0 |
| dhs_customer_pricing.json | d15a0816334abea3 |
| dhs_unmatched_time_corrections.json | 6226a605d6b6f330 |
| dhs_timeoff_seed.json | 44aca688a4a1244f |
| dhs_safety_seed.json | 1684ff52fa06a76c |
| dhs_jobsite_compliance_seed.json | de0ec276fd570148 |
| dhs_training_seed.json | cb7355dafdeb1575 |
| dhs_payroll_name_aliases.json | 4e64cacce280507d |
| dhs_customer_name_aliases.json | 8d6d039affd24e16 |
| dhs_timesheet_entries_seed.json | b03e4d099784f29d |
| dhs_person_name_map.json | 3ee7dc1c8a52b400 |

The full SHA-256 of every file in this folder is in `MANIFEST_SHA256.txt`.
