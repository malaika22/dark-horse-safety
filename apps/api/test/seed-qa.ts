import { createHash } from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { yardTodayYmd } from '../src/common/utils/yard-time.util';
import {
  assertSafeTestEnv,
  assertTestDatabase,
  effectiveEnv,
} from './test-env';
import { ensureQaUsers } from './test-users';

type Db = PrismaClient | Prisma.TransactionClient;

/** The same id for the same name on every run, so a second run finds its own rows and removal deletes no others. */
export function qaId(name: string) {
  const hex = createHash('sha256').update(`dhs-qa-seed:${name}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Midnight UTC of the Texas day `offset` days from today, as the date columns hold it. */
export function yardDay(offset: number) {
  const day = new Date(`${yardTodayYmd()}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  return day;
}

const ymd = (day: Date) => day.toISOString().slice(0, 10);

export const QA_CUSTOMER = qaId('customer');

/** Every row the seed makes, by Prisma model, parents before children. Nothing here points at a row it did not make. */
export function qaRows() {
  const customerId = QA_CUSTOMER;
  const contactId = qaId('contact');
  const expired = qaId('employee expired');
  const timeOff = qaId('employee time off');

  // A truck is no row of its own today: it is a name the fleet pages collect from the inspections, calibrations and
  // repairs that carry it (trucks.snapshot.ts). So these assets are what makes QA-TRUCK-1 (ready) and 2 (needs review).
  const inspection = (
    asset: string,
    truck: string,
    result: 'PASS' | 'FAILED' = 'PASS',
  ) => ({
    id: qaId(`inspection ${asset}`),
    code: `QA-INS-${asset}`,
    assetCode: `QA-${asset}`,
    assetLabel: `QA ${asset}`,
    parentTruck: truck,
    inspectorName: 'QA-Tech-One',
    inspectedAt: yardDay(-1),
    result,
    status:
      result === 'PASS' ? ('COMPLETE' as const) : ('NEEDS_REVIEW' as const),
    type: 'QA INSPECTION',
  });
  const calibration = (
    asset: string,
    truck: string,
    due: number | null,
    status: 'CURRENT' | 'DUE_SOON' | 'OVERDUE',
    result: 'PASS' | 'FAILED' = 'PASS',
  ) => ({
    id: qaId(`calibration ${asset}`),
    code: `QA-CAL-${asset}`,
    assetCode: `QA-${asset}`,
    assetLabel: `QA ${asset}`,
    model: 'QA MONITOR',
    parentTruck: truck,
    lastCalAt: yardDay(-200),
    nextDueAt: due === null ? null : yardDay(due),
    result,
    status,
  });
  const price = (
    name: string,
    rate: number,
    rateType: string,
    unit: string,
  ) => ({
    list: {
      id: qaId(`price list ${name}`),
      code: `QA-ITEM-${name}`,
      name: `QA ${name}`,
      dhsRate: rate,
      unit: rateType,
      duration: unit,
      autoSync: false,
    },
    rule: {
      id: qaId(`price rule ${name}`),
      code: `QA-PR-${name}`,
      serviceItem: `QA ${name}`,
      rateType,
      rate,
      unit,
      appliesTo: 'ALL_SITES',
      customerId,
    },
  });
  const prices = [
    price('HOURLY', 100, 'Per Hour', 'Hour'),
    price('DAY RATE', 1000, 'Per Day', 'Day'),
    price('RENTAL', 50, 'Per Day', 'Day'),
    price('EACH', 10, 'Per Unit', 'Unit'),
  ];
  const form = (name: string, due: string) => ({
    form: {
      id: qaId(`form ${name}`),
      code: `QA-FORM-${name}`,
      title: `QA ${name}`,
      status: 'ACTIVE' as const,
      definition: [
        {
          id: 'main',
          title: 'QA section',
          required: true,
          fields: [
            { id: 'ready', type: 'CHECKBOX', label: 'QA ready' },
            { id: 'note', type: 'TEXT', label: 'QA note', required: true },
          ],
        },
      ],
    },
    rule: {
      id: qaId(`form rule ${name}`),
      code: `QA-FR-${name}`,
      formTemplate: `QA ${name}`,
      required: true,
      hardGate: true,
      due,
      appliesTo: 'ALL_JOBS',
      customerId,
    },
  });
  const forms = [
    form('PRE JOB', 'BEFORE_CLOCK_IN'),
    form('AT CLOSEOUT', 'BEFORE_CLOSEOUT'),
  ];
  const employee = (id: string, name: string) => ({
    id,
    code: name.toUpperCase(),
    firstName: 'QA',
    lastName: name,
    displayName: name,
    roleTitle: 'QA-Technician',
    email: `${name.toLowerCase()}@qa.invalid`,
    mobileAppAccess: false,
    sendInvite: false,
  });

  return {
    customer: [{ id: customerId, code: 'QA-CUST-1', name: 'QA Customer One' }],
    contact: [
      {
        id: contactId,
        code: 'QA-CON-1',
        fullName: 'QA Contact One',
        email: 'qa-contact-one@qa.invalid',
        mobile: '432-555-0101',
        isPrimary: true,
        primaryCustomerId: customerId,
      },
    ],
    contactCustomer: [
      { id: qaId('contact link'), contactId, customerId, isPrimary: true },
    ],
    location: [
      {
        id: qaId('location'),
        code: 'QA-LOC-1',
        name: 'QA Site A',
        latitude: 32,
        longitude: -102,
        geofenceRadius: '0.5 mi',
        siteContactId: contactId,
        customerId,
      },
    ],
    itemRateMapping: prices.map((row) => row.list),
    pricingRule: prices.map((row) => row.rule),
    safetyForm: forms.map((row) => row.form),
    formRule: forms.map((row) => row.rule),
    employee: [
      employee(expired, 'QA-Expired-Cert'),
      employee(timeOff, 'QA-Time-Off'),
    ],
    trainingRecord: [
      {
        id: qaId('expired record'),
        employeeId: expired,
        topic: 'QA H2S',
        completedAt: yardDay(-366),
        expiryAt: yardDay(-1),
        verification: 'VERIFIED' as const,
        status: 'EXPIRED' as const,
      },
    ],
    trainingCertificate: [
      {
        id: qaId('expired certificate'),
        employeeId: expired,
        label: 'QA H2S',
        expiryAt: yardDay(-1),
        verification: 'VERIFIED' as const,
      },
    ],
    timeOffRequest: [
      {
        id: qaId('time off'),
        employeeId: timeOff,
        type: 'PTO' as const,
        status: 'APPROVED' as const,
        startDate: yardDay(0),
        endDate: yardDay(2),
        startLabel: ymd(yardDay(0)),
        endLabel: ymd(yardDay(2)),
        requestedLabel: ymd(yardDay(0)),
        dayCount: 3,
        hoursRequested: 24,
        reason: 'QA time off',
      },
    ],
    fleetInspection: [
      inspection('READY', 'QA-TRUCK-1'),
      inspection('OUT-OF-SERVICE', 'QA-TRUCK-2'),
      inspection('FAILED', 'QA-TRUCK-2', 'FAILED'),
    ],
    fleetCalibration: [
      calibration('READY', 'QA-TRUCK-1', 165, 'CURRENT'),
      calibration('CAL-DUE-SOON', 'QA-TRUCK-1', 10, 'DUE_SOON'),
      calibration('CAL-NO-DUE-DATE', 'QA-TRUCK-1', null, 'CURRENT'),
      calibration('CAL-EXPIRED', 'QA-TRUCK-2', -1, 'OVERDUE'),
      calibration('CAL-FAILED', 'QA-TRUCK-2', 165, 'CURRENT', 'FAILED'),
    ],
    fleetRepairRequest: [
      {
        id: qaId('repair'),
        code: 'QA-REP-1',
        assetCode: 'QA-IN-REPAIR',
        assetLabel: 'QA IN-REPAIR',
        issue: 'QA open repair',
        priority: 'MEDIUM' as const,
        status: 'OPEN' as const,
        parentTruck: 'QA-TRUCK-2',
      },
    ],
    fleetAssetProfile: [
      ['OUT-OF-SERVICE', { status: 'OUT OF SERVICE' }] as const,
      ['CHECKED-OUT', { checkedOutTo: 'QA-Tech-One' }] as const,
      ['LOW-STOCK', { kind: 'CONSUMABLE', quantity: 1, minimum: 5 }] as const,
    ].map(([asset, profile]) => ({
      id: qaId(`profile ${asset}`),
      assetCode: `QA-${asset}`,
      profile: { name: `QA ${asset}`, home: 'QA-TRUCK-2', ...profile },
    })),
    unaccountedAsset: [
      {
        id: qaId('missing asset'),
        assetCode: 'QA-MISSING',
        assetLabel: 'QA MISSING',
        lastTruck: 'QA-TRUCK-2',
        markedMissingAt: yardDay(-1),
      },
    ],
  };
}

type Rows = ReturnType<typeof qaRows>;
export type QaModel = keyof Rows;

/** The three calls used here, for a model picked by name. */
type Table = {
  upsert(args: {
    where: { id: string };
    create: object;
    update: object;
  }): Promise<unknown>;
  count(args: { where: { id: { in: string[] } } }): Promise<number>;
  deleteMany(args: {
    where: { id: { in: string[] } };
  }): Promise<{ count: number }>;
};
const tableOf = (db: Db, model: QaModel) => db[model] as unknown as Table;
const entries = () => Object.entries(qaRows()) as [QaModel, { id: string }[]][];

async function guard(db: Db) {
  assertSafeTestEnv();
  await assertTestDatabase(db);
}

/** Makes the QA records, or puts them back as they should be. Test databases only. */
export async function seedQa(db: Db) {
  await guard(db);
  for (const [model, rows] of entries())
    for (const row of rows)
      await tableOf(db, model).upsert({
        where: { id: row.id },
        create: row,
        update: row,
      });
}

/** How many of the seed's own rows are there now, by model. */
export async function countQaSeed(db: Db) {
  const counts: Partial<Record<QaModel, number>> = {};
  for (const [model, rows] of entries())
    counts[model] = await tableOf(db, model).count({
      where: { id: { in: rows.map((row) => row.id) } },
    });
  return counts as Record<QaModel, number>;
}

/**
 * Deletes the seed's own rows, children first. Deleting a customer or employee would take the jobs, tickets and hours
 * linked to it along, so it stops, with nothing deleted, while a row the seed did not make still points at one.
 */
export async function removeQaSeed(db: Db) {
  await guard(db);
  if ('$transaction' in db) await db.$transaction((tx) => remove(tx));
  else await remove(db);
}

async function remove(tx: Prisma.TransactionClient) {
  for (const [model, rows] of entries().reverse()) {
    const ids = rows.map((row) => row.id);
    const table = `"${model[0].toUpperCase()}${model.slice(1)}"`;
    const links = await tx.$queryRaw<{ child: string; column: string }[]>`
      SELECT conrelid::regclass::text AS child, attname::text AS "column"
      FROM pg_constraint JOIN pg_attribute ON attrelid = conrelid AND attnum = conkey[1]
      WHERE contype = 'f' AND confrelid = ${table}::regclass`;
    for (const { child, column } of links) {
      const [{ n }] = await tx.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM ${child} WHERE "${column}" = ANY($1)`,
        ids,
      );
      if (n)
        throw new Error(
          `QA seed not removed: ${n} ${child} rows a test made still use a QA ${model}. Remove those first.`,
        );
    }
    await tableOf(tx, model).deleteMany({ where: { id: { in: ids } } });
  }
}

/** By hand, from apps/api: npx ts-node test/seed-qa.ts [--remove] */
async function main() {
  assertSafeTestEnv();
  const db = new PrismaClient({ datasourceUrl: effectiveEnv().DATABASE_URL });
  try {
    if (process.argv.includes('--remove')) await removeQaSeed(db);
    else {
      await ensureQaUsers(db);
      await seedQa(db);
    }
    console.log(await countQaSeed(db));
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module)
  main().catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
