import { ConflictException } from '@nestjs/common';
import { CRM_CODE_PREFIX } from './utils/code.util';

/**
 * The one rule for "this row came from the client's files": such a record is read, never changed.
 * It reads the mark each loader already writes, so no column and no data step is needed.
 */
type Marks = {
  /** WorkOrder: only the loader sets recordKind (work_order, sales_fragment, other_revenue_fragment). */
  JOB: { recordKind: string | null };
  /** SalesTicket: the loader's NetSuite state. */
  TICKET: { netsuiteStatus: string | null };
  /** SafetyFormSubmission: the code of its form (SF-HANDOFF-JSA, SF-HANDOFF-PTW, ...). */
  FORM: { formCode: string };
  /** TimeEntry: where it came from. */
  TIME: { source: string };
  /** FleetInspection and FleetCalibration: the loader's codes, INS-H-<hash> and CAL-H-<hash>. The app numbers its own. */
  INSPECTION: { code: string };
  CALIBRATION: { code: string };
  /** FleetRepairRequest: REP-H-<hash>. The app numbers its own REP-0001 and RR-2001. */
  REPAIR: { code: string };
  /** Expense: EXP-H-<hash>. The app numbers its own EXP-0001. */
  EXPENSE: { code: string };
  /** CustomerOwnedEquipment: COE-H-<hash>, one check of a customer's device. The app numbers its own COE-0001. */
  DEVICE: { code: string };
  /** Customer: the client's own number or NM-<name>. The app numbers its own CUST-0001. */
  CUSTOMER: { code: string };
  /** Contact: CON-H-<hash>. The app numbers its own CON-0001. */
  CONTACT: { code: string };
  /** Location: LOC-<12 hex characters of its name>. The app numbers its own LOC-0001. */
  SITE: { code: string };
};
export type ClientRecordKind = keyof Marks;

const IS_CLIENT: { [K in ClientRecordKind]: (row: Marks[K]) => boolean } = {
  JOB: (row) => row.recordKind != null,
  TICKET: (row) => row.netsuiteStatus === 'PRE_PLATFORM',
  FORM: (row) => row.formCode.startsWith('SF-HANDOFF-'),
  TIME: (row) => row.source === 'IMPORTED',
  INSPECTION: (row) => row.code.startsWith('INS-H-'),
  CALIBRATION: (row) => row.code.startsWith('CAL-H-'),
  REPAIR: (row) => row.code.startsWith('REP-H-'),
  EXPENSE: (row) => row.code.startsWith('EXP-H-'),
  DEVICE: (row) => row.code.startsWith('COE-H-'),
  CUSTOMER: (row) => !row.code.startsWith(`${CRM_CODE_PREFIX.customer}-`),
  CONTACT: (row) => row.code.startsWith('CON-H-'),
  SITE: (row) => /^LOC-[0-9a-f]{12}$/.test(row.code),
};

const WORD: Record<ClientRecordKind, string> = {
  JOB: 'work order',
  TICKET: 'ticket',
  FORM: 'form',
  TIME: 'time entry',
  INSPECTION: 'inspection',
  CALIBRATION: 'calibration',
  REPAIR: 'repair request',
  EXPENSE: 'expense',
  DEVICE: 'device check',
  CUSTOMER: 'customer',
  CONTACT: 'contact',
  SITE: 'site',
};

/** The same marks as filters, for a query that must leave the client's rows out. */
export const NOT_CLIENT = {
  JOB: { recordKind: null },
  TIME: { source: { not: 'IMPORTED' as const } },
  INSPECTION: { code: { not: { startsWith: 'INS-H-' } } },
  CALIBRATION: { code: { not: { startsWith: 'CAL-H-' } } },
  REPAIR: { code: { not: { startsWith: 'REP-H-' } } },
  EXPENSE: { code: { not: { startsWith: 'EXP-H-' } } },
};

export function isClientRecord<K extends ClientRecordKind>(kind: K, row: Marks[K]) {
  return IS_CLIENT[kind](row);
}

/** Why it can't be changed, or null. */
export function clientRecordReason<K extends ClientRecordKind>(kind: K, row: Marks[K]) {
  return isClientRecord(kind, row)
    ? `Client history: this ${WORD[kind]} came from the client's records, so it is read-only.`
    : null;
}

/** The client's customers, contacts and sites can be corrected and added to, but never leave the lists. */
export function assertCanArchive(kind: 'CUSTOMER' | 'CONTACT' | 'SITE', rows: { code: string }[]) {
  const n = rows.filter((row) => isClientRecord(kind, row)).length;
  if (!n) return;
  const which = rows.length === 1 ? `This ${WORD[kind]} came` : `${n} of these ${rows.length} ${WORD[kind]}s came`;
  throw new ConflictException({ code: 'CLIENT_RECORD', message: `${which} from the client's records, so ${rows.length === 1 ? 'it' : 'they'} can't be archived.` });
}

export function assertNotClientRecord<K extends ClientRecordKind>(kind: K, row: Marks[K]) {
  const message = clientRecordReason(kind, row);
  if (message) throw new ConflictException({ code: 'CLIENT_RECORD', message });
}
