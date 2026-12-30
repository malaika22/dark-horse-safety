import { Prisma } from '@prisma/client';
import {
  assetForms,
  calibrationForms,
  jobCharges,
  lineUnit,
  openItems,
} from './work-order-detail';
import { woJobType } from './work-orders.service';

const line = (
  sales_ticket: string,
  item: string,
  quantity: number,
  unit_price: number,
) => ({
  sales_ticket,
  item,
  quantity,
  unit_price,
  line_total: quantity * unit_price,
});
const client = (over: object = {}) => ({
  ticketNumbers: ['11110001'],
  ticketTotals: [{ sales_ticket: '11110001', amount: 100 }],
  lines: [line('11110001', 'QA TECH (PER HOUR)', 4, 25)],
  otherDocuments: [],
  otherLines: [],
  ...over,
});
const clientRow = {
  id: 't1',
  code: 'ST-QA-1',
  status: 'APPROVED' as const,
  submissionNumber: '11110001',
  submittedValue: 100,
  adjustedValue: null,
  detailPacket: null,
  createdAt: new Date('2026-01-07T00:00:00.000Z'),
  officeLines: [],
};
const discount = { id: 'o1', salesTicketId: 'b', kind: 'DISCOUNT', amount: new Prisma.Decimal(-20), reason: 'QA AGREED', createdById: 'u1', createdByName: 'QA Boss', createdAt: new Date('2026-01-08T00:00:00.000Z'), removedAt: null, removedByName: null };
const charges = (over: Partial<Parameters<typeof jobCharges>[0]> = {}) =>
  jobCharges({
    client: client(),
    invoiced: new Map(),
    tickets: [clientRow],
    quoteAmount: null,
    loadedAmount: null,
    ...over,
  });

describe('lineUnit', () => {
  it('reads the unit from the item name and makes none up', () => {
    expect(lineUnit('QA TECHNICIAN (PER HOUR)')).toBe('HOUR');
    expect(lineUnit('QA TECH TIME')).toBe('HOUR');
    expect(lineUnit('QA TRAILER (PER DAY)')).toBe('DAY');
    expect(lineUnit('QA ROUND TRIP MILEAGE')).toBe('MILE');
    expect(lineUnit('QA AIR TRAILER')).toBeNull();
  });
});

describe('jobCharges', () => {
  it('shows a client ticket as its lines and links it to the app ticket', () => {
    const { documents, billed } = charges({
      invoiced: new Map([['11110001', 100]]),
    });
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({
      kind: 'TICKET',
      number: '11110001',
      ticketId: 't1',
      status: null,
      total: 100,
      linesDiffer: false,
      lines: [
        {
          item: 'QA TECH (PER HOUR)',
          quantity: 4,
          unit: 'HOUR',
          unitPrice: 25,
          total: 100,
        },
      ],
    });
    expect(billed).toBe(100);
  });

  it('splits several tickets by the number on each line', () => {
    const { documents, billed } = charges({
      client: client({
        ticketNumbers: ['11110001', '11110002', '11110003'],
        ticketTotals: [
          { sales_ticket: '11110001', amount: 100 },
          { sales_ticket: '11110002', amount: 60.5 },
          { sales_ticket: '11110003', amount: null },
        ],
        lines: [
          line('11110002', 'QA MILEAGE', 11, 5.5),
          line('11110001', 'QA TECH (PER HOUR)', 4, 25),
        ],
      }),
    });
    expect(
      documents.map((d) => [d.number, d.lines.length, d.total, d.linesDiffer]),
    ).toEqual([
      ['11110001', 1, 100, false],
      ['11110002', 1, 60.5, false],
      // a number with no lines and no total is still shown, with nothing invented
      ['11110003', 0, null, false],
    ]);
    expect(billed).toBe(160.5);
  });

  it('keeps cash sales and field tickets apart from sales tickets, each with its own lines', () => {
    const { documents, billed } = charges({
      client: client({
        otherDocuments: [
          {
            submission_number: 'QA-CS',
            form: 'QA CASH SALE',
            date: '2026-01-08T00:00:00',
            amount: 40,
          },
        ],
        otherLines: [
          {
            document: 'QA-CS',
            item: 'QA PART',
            quantity: 2,
            unit_price: 20,
            line_total: 40,
          },
          {
            document: 'QA-OTHER',
            item: 'QA PART',
            quantity: 1,
            unit_price: 9,
            line_total: 9,
          },
        ],
      }),
    });
    expect(documents[1]).toMatchObject({
      kind: 'OTHER',
      name: 'QA CASH SALE',
      number: 'QA-CS',
      date: '2026-01-08',
      ticketId: null,
      total: 40,
    });
    expect(documents[1].lines).toHaveLength(1);
    expect(billed).toBe(140);
  });

  it('nothing billed is null, not zero', () => {
    expect(
      charges({
        client: client({ ticketNumbers: [], ticketTotals: [], lines: [] }),
        tickets: [],
      }),
    ).toEqual({
      documents: [],
      billed: null,
      waiting: null,
      quoted: null,
    });
    expect(charges({ client: null, tickets: [], loadedAmount: 500 })).toEqual({
      documents: [],
      billed: null, // the expected amount on an app job is not a bill
      waiting: null,
      quoted: null,
    });
  });

  it('flags lines that do not add up to the ticket total', () => {
    const { documents } = charges({
      client: client({
        ticketTotals: [{ sales_ticket: '11110001', amount: 150 }],
      }),
      invoiced: new Map([['11110001', 150]]),
    });
    expect(documents[0]).toMatchObject({
      linesTotal: 100,
      ticketTotal: 150,
      total: 150,
      linesDiffer: true,
    });
  });

  it('a discounted ticket keeps both its total and what was invoiced', () => {
    const { documents, billed } = charges({
      invoiced: new Map([['11110001', 90]]),
    });
    expect(documents[0]).toMatchObject({
      ticketTotal: 100,
      total: 90,
      linesDiffer: false,
    });
    expect(billed).toBe(90);
  });

  it("counts an app ticket as billed only once it is approved, with the office's own lines", () => {
    const app = (over: object) => ({
      ...clientRow,
      submissionNumber: null,
      detailPacket: {
        lineItems: [{ item: 'QA PER DAY', qty: 2, rate: 50, amount: 100 }],
      },
      ...over,
    });
    const { documents, billed, waiting } = charges({
      client: null,
      tickets: [
        app({ id: 'a', status: 'SUBMITTED' }),
        app({ id: 'b', status: 'ADJUSTED', adjustedValue: 80, officeLines: [discount] }),
        app({ id: 'c', status: 'CANCELLED' }),
      ],
    });
    expect(documents.map((d) => [d.ticketId, d.status, d.total])).toEqual([
      ['a', 'SUBMITTED', 100],
      ['b', 'ADJUSTED', 80],
      ['c', 'CANCELLED', 100],
    ]);
    expect(documents[0].lines[0]).toMatchObject({ quantity: 2, unit: 'DAY' });
    // The technician's line stays, the office's is one more, marked as such, and they add up.
    expect(documents[1]).toMatchObject({ linesTotal: 80, ticketTotal: 80, linesDiffer: false });
    expect(documents[1].lines).toEqual([
      { item: 'QA PER DAY', quantity: 2, unit: 'DAY', unitPrice: 50, total: 100 },
      { item: 'Discount', quantity: null, unit: null, unitPrice: null, total: -20, office: { id: 'o1', kind: 'DISCOUNT', reason: 'QA AGREED', by: 'QA Boss', at: '2026-01-08T00:00:00.000Z' } },
    ]);
    expect([billed, waiting]).toEqual([80, 100]);
  });
});

describe('openItems', () => {
  const job = {
    status: 'OPEN',
    crew: 1,
    formsDone: true,
    missingForms: [],
    returnedForms: [],
    closeout: { id: 'c1', status: 'ACCEPTED' },
    tickets: [{ id: 't1', code: 'ST-QA-1', status: 'APPROVED' }],
    poMissing: false,
  };

  it('is empty when nothing is missing, and on finished jobs', () => {
    expect(openItems(job)).toEqual([]);
    for (const status of ['COMPLETE', 'ARCHIVED'])
      expect(
        openItems({ ...job, status, crew: 0, formsDone: false, tickets: [] }),
      ).toEqual([]);
  });

  it('lists what is missing; only forms block the approval', () => {
    const items = openItems({
      status: 'IN_PROGRESS',
      crew: 0,
      formsDone: false,
      missingForms: ['QA PERMIT'],
      returnedForms: [],
      closeout: { id: 'c1', status: 'PENDING' },
      tickets: [{ id: 't1', code: 'ST-QA-1', status: 'UNDER_REVIEW' }],
      poMissing: true,
    });
    expect(items.map((i) => [i.key, i.blocks, i.href])).toEqual([
      ['crew', false, null],
      ['forms', true, null],
      ['closeout', false, '/operations/review/closeouts/c1'],
      ['ticket', false, '/operations/sales-tickets/t1'],
      ['po', false, null],
    ]);
    expect(items[1].label).toBe('Missing forms: QA PERMIT');
    const both = openItems({ ...job, formsDone: false, missingForms: ['QA PERMIT'], returnedForms: ['QA JSA'] });
    expect(both.map((i) => i.label)).toEqual(['Missing forms: QA PERMIT', 'Returned to the technician: QA JSA']);
  });
});

describe('forms of a job', () => {
  it('an inspection form for several assets is one form with a page per asset', () => {
    const row = {
      result: 'PASS',
      formName: 'QA INSPECTION',
      type: null,
      submissionNumber: 'QA-1',
      inspectorName: 'Q. TESTER',
      inspectedAt: new Date('2026-01-07T00:00:00.000Z'),
    };
    const forms = assetForms([
      { ...row, id: 'i1', assetCode: 'QA-A' },
      { ...row, id: 'i2', assetCode: 'QA-B' },
      { ...row, id: 'i3', assetCode: 'QA-A', submissionNumber: 'QA-2' },
    ]);
    expect(forms.map((f) => [f.number, f.assets?.length, f.href])).toEqual([
      ['QA-1', 2, null],
      ['QA-2', 1, '/fleet/inspections/i3'],
    ]);
  });

  it('calibration reports have no page of their own', () => {
    expect(
      calibrationForms([
        {
          form: 'QA MONITOR INSPECTION',
          submission_number: 'QA-BC',
          date: '2026-01-07',
          devices: [{}, {}],
        },
      ]),
    ).toMatchObject([{ kind: 'CALIBRATION', href: null, devices: 2 }]);
    expect(calibrationForms(null)).toEqual([]);
  });

  it('rig work orders have a job type', () => {
    const rig = { jobType: null, category: 'RIG', submissionNumber: 'QA-1' };
    expect(woJobType(rig)).toBe('RIG');
    // STANDARD is the client's form kind, not a job type
    expect(woJobType({ ...rig, category: 'STANDARD' })).toBe('—');
    expect(woJobType({ ...rig, jobType: 'Inspections' })).toBe('INSPECTIONS');
  });
});
