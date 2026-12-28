import { openRentalCheckouts } from './assets.service';

describe('openRentalCheckouts', () => {
  const report = {
    assetCode: 'DHS-0001',
    date: '2026-09-01',
    direction: 'CHECKING OUT',
    customer: 'ACME',
    workOrder: '123',
    condition: 'GOOD',
    submission: '2026 1-RC',
    appHolder: null,
    appCheckInAt: null,
  };

  it('keeps a report checkout with no app state and drops the app fields', () => {
    expect(openRentalCheckouts([report])).toEqual([
      { assetCode: 'DHS-0001', date: '2026-09-01', direction: 'CHECKING OUT', customer: 'ACME', workOrder: '123', condition: 'GOOD', submission: '2026 1-RC' },
    ]);
  });

  it('lets an app checkout or an app check-in on or after the report date win', () => {
    expect(openRentalCheckouts([{ ...report, appHolder: 'A. TECH' }])).toEqual([]);
    expect(openRentalCheckouts([{ ...report, appCheckInAt: '2026-09-01T10:00:00.000Z' }])).toEqual([]);
    expect(openRentalCheckouts([{ ...report, appCheckInAt: '2026-08-31T10:00:00.000Z' }])).toHaveLength(1);
  });

  it('reads the app check-in by its yard (Texas) day, not its UTC date', () => {
    // 8:30 PM CT on Sep 1 is already Sep 2 in UTC: a report checkout on Sep 2 came after it.
    expect(openRentalCheckouts([{ ...report, date: '2026-09-02', appCheckInAt: '2026-09-02T01:30:00.000Z' }])).toHaveLength(1);
  });

  it('ignores a latest entry that is a check-in', () => {
    expect(openRentalCheckouts([{ ...report, direction: 'CHECKING IN' }])).toEqual([]);
  });
});
