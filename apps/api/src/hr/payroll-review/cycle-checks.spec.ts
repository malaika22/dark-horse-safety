import { toCycleCheck } from './cycle-checks';

describe('toCycleCheck', () => {
  it('folds unclassified hours into regular and keeps the pay split equal to gross', () => {
    const c = toCycleCheck({
      employee_name: 'X',
      unclassified_hours: 80.25,
      regular_hours: 0,
      overtime_hours: 4,
      pto_hours: 8,
      overtime_pay: 150.5,
      pto_pay: 200,
      unclassified_pay: 2000.1,
      other_pay: 50,
      gross_pay: 2400.6,
    });
    expect(c.regularHours).toBe(80.25);
    expect(c.overtimeHours).toBe(4);
    expect(c.ptoHours).toBe(8);
    expect(c.regularPay).toBe(2050.1);
    expect(c.regularPay + c.overtimePay + c.ptoPay).toBeCloseTo(c.gross, 2);
  });

  it('treats missing values as zero', () => {
    expect(toCycleCheck({})).toEqual({
      employeeName: '',
      regularHours: 0,
      overtimeHours: 0,
      ptoHours: 0,
      regularPay: 0,
      overtimePay: 0,
      ptoPay: 0,
      gross: 0,
    });
  });
});
