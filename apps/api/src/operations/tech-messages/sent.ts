/** What a technician can send to the office from the phone, whichever table keeps it. */
export const SENT_KINDS = ['MESSAGE', 'HELP', 'CHECK_IN', 'HOME_ADDRESS', 'LOCATION_ACCESS'] as const;
export type SentKind = (typeof SENT_KINDS)[number];
/** NOTED: a check-in needs no answer, so it is never open. */
export type SentState = 'OPEN' | 'DONE' | 'APPROVED' | 'REJECTED' | 'NOTED';

export const isRequest = (kind: SentKind) => kind === 'HOME_ADDRESS' || kind === 'LOCATION_ACCESS';

const ISSUES: Record<string, string> = {
  SAFETY_ISSUE: 'safety issue',
  EQUIPMENT_ISSUE: 'equipment issue',
  CUSTOMER_ISSUE: 'customer issue',
  SCHEDULE_ISSUE: 'schedule issue',
  FORM_DOCUMENT_ISSUE: 'form or document',
};

export function kindWords(kind: SentKind, issueType?: string | null) {
  if (kind === 'HELP') return `Call for help${issueType && ISSUES[issueType] ? `: ${ISSUES[issueType]}` : ''}`;
  return { MESSAGE: 'Message', CHECK_IN: 'On-call check-in', HOME_ADDRESS: 'New home address', LOCATION_ACCESS: 'Location access' }[kind];
}

/** The phone's check-in keeps its place in its text: "On-call check-in at 32.78,-96.8 (inside the area)". */
export function checkInPlace(body: string) {
  const at = /at (-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(body);
  const area = /\((inside|outside) the area\)/.exec(body)?.[1];
  return {
    text: area ? `Checked in, ${area} the area of the shift` : at ? 'Checked in' : 'Checked in, without a location',
    lat: at ? Number(at[1]) : null,
    lng: at ? Number(at[2]) : null,
  };
}

type About = { kind: SentKind; subject: string | null; jobCode: string | null };

/** "your call for help on WO-100", for a sentence the technician reads. */
export function yourWords({ kind, subject, jobCode }: About) {
  if (kind === 'CHECK_IN') return 'your on-call check-in';
  if (kind === 'HELP') return `your call for help${jobCode ? ` on ${jobCode}` : ''}`;
  return `your message${subject ? ` "${subject}"` : ''}${jobCode ? ` about ${jobCode}` : ''}`;
}
