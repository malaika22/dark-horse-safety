export const RESET_REASONS = [
  'DEVICE REPLACED',
  'APP REINSTALL NEEDED',
  'PERSISTENT SYNC ERROR',
  'DEVICE DECOMMISSIONED',
] as const;

export const SYNC_ERROR_CASES = [
  { code: 'MS-413', title: 'PAYLOAD TOO LARGE', guidance: 'USUALLY PHOTOS · COMPRESS OR RETAKE', sortOrder: 1 },
  { code: 'MS-409', title: 'DUPLICATE SUBMISSION', guidance: 'SAME ITEM SENT TWICE · KEEP THE FIRST, DISCARD THE COPY', sortOrder: 2 },
  { code: 'MS-410', title: 'STALE REFERENCE', guidance: 'WO CANCELLED AFTER CAPTURE · REASSIGN TO AN OPEN WO OR DISCARD', sortOrder: 3 },
  { code: 'MS-401', title: 'AUTHENTICATION EXPIRED', guidance: 'TECHNICIAN SIGNS IN AGAIN · QUEUE RESUMES AUTOMATICALLY', sortOrder: 4 },
  { code: 'MS-504', title: 'SERVER TIMEOUT', guidance: 'TRANSIENT · RETRY SYNC, ESCALATE AFTER 3 FAILURES', sortOrder: 5 },
];

/** The label of a phone somebody signed out of; its status stays OFFLINE. */
export const SIGNED_OUT = 'SIGNED OUT';
