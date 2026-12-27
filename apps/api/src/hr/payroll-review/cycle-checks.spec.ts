import { randomBytes } from 'crypto';
import { encryptRow } from '../employees/restricted.service';
import { PAY_DATASET, payAmounts, toCycleCheck } from './cycle-checks';

describe('toCycleCheck', () => {
  const hours = {
    employee_name: 'X',
    unclassified_hours: 80.25,
    regular_hours: 0,
    overtime_hours: 4,
    pto_hours: 8,
    other_hours: 2,
  };
  const pay = {
    overtime_pay: 150.5,
    pto_pay: 200,
    unclassified_pay: 2000.1,
    other_pay: 50,
    gross_pay: 2400.6,
  };

  it('takes the pay from the decrypted fields and splits other pay out of regular pay', () => {
    const c = toCycleCheck(hours, pay);
    expect(c.regularHours).toBe(80.25);
    expect(c.otherHours).toBe(2);
    expect(c.hasPay).toBe(true);
    expect(c.regularPay).toBe(2000.1);
    expect(c.otherPay).toBe(50);
    expect(c.regularPay + c.overtimePay + c.ptoPay + c.otherPay).toBeCloseTo(
      c.gross,
      2,
    );
  });

  it('marks the pay as not available when the amounts could not be read', () => {
    const c = toCycleCheck(hours, null);
    expect(c.hasPay).toBe(false);
    expect(c.gross).toBe(0);
    expect(c.overtimeHours).toBe(4);
  });

  it('treats missing hours as zero', () => {
    expect(toCycleCheck({})).toMatchObject({
      employeeName: '',
      regularHours: 0,
      otherHours: 0,
      hasPay: false,
    });
  });
});

describe('payAmounts', () => {
  const key = randomBytes(32);
  const prev = process.env.RESTRICTED_DATA_KEY;
  afterEach(() => {
    process.env.RESTRICTED_DATA_KEY = prev;
  });

  it('decrypts the rows of one dataset by record key, and gives null without a key', async () => {
    const recordKey = 'payroll_check|A, B|2026-10-09|0';
    const row = {
      dataset: PAY_DATASET,
      recordKey,
      ...encryptRow(key, PAY_DATASET, recordKey, { gross_pay: 12.5 }),
    };
    const findMany = jest.fn().mockResolvedValue([row]);
    const prisma = { restrictedRecord: { findMany } } as never;

    delete process.env.RESTRICTED_DATA_KEY;
    expect(
      await payAmounts(prisma, 'payroll_check', ['A, B|2026-10-09|0']),
    ).toBeNull();

    process.env.RESTRICTED_DATA_KEY = key.toString('base64');
    const out = await payAmounts(prisma, 'payroll_check', [
      'A, B|2026-10-09|0',
    ]);
    expect(out?.get('A, B|2026-10-09|0')).toEqual({ gross_pay: 12.5 });
    const [arg] = findMany.mock.calls[0] as [
      { where: { recordKey: { in: string[] } } },
    ];
    expect(arg.where.recordKey.in).toEqual([recordKey]);
  });
});
