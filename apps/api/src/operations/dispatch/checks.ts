import { yardYmd } from '../../common/utils/yard-time.util';
import type { PoState } from '../../crm/work-orders/job-po';
import { hoursWords, meet, type Span } from './job-hours';
import { byOutcome, checkId, type Check, type Outcome } from '../../fleet/readiness/readiness';

/**
 * The rules asked before somebody is put on a job, moved, or sent the job on the phone. No database here: what the rules
 * need is read in one go by checks.service. A new rule is one more function of these facts.
 *
 * BLOCK refuses the save. WARNING is said and lets it through. NOT_CHECKED: nothing on file to check it with. A rule
 * never answers OK without having read something.
 */
export { byOutcome, checkId, type Check, type Outcome };

/** Days are "YYYY-MM-DD", which compare as text. */
export type CertificateFact = { id: string; label: string; given: string | null; expires: string | null; expired: boolean };
export type OtherJobFact = { assignmentId: string; workOrderId: string; code: string; span: Span };
export type PersonFacts = {
  id: string;
  name: string;
  /** No longer works here. */
  gone: boolean;
  active: boolean;
  onLeave: boolean;
  timeOff: Array<{ id: string; startDate: Date; endDate: Date }>;
  certificates: CertificateFact[];
  /** Their other jobs around that day. */
  otherJobs: OtherJobFact[];
};

/** True when the time off covers the yard day `key` (dates compared as days, so the last day counts). */
export function onTimeOff(time: { startDate: Date; endDate: Date }, key: string) {
  return yardYmd(time.startDate) <= key && key <= yardYmd(time.endDate);
}

const dayWords = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** "J. Smith", also when the client's record is in capitals. */
export function personName(first: string, last: string) {
  const name = last.trim();
  const plain = /[a-z]/.test(name) ? name : name.replace(/[A-Z]{3,}/g, (word) => word[0] + word.slice(1).toLowerCase());
  return [first.trim() && `${first.trim()[0].toUpperCase()}.`, plain].filter(Boolean).join(' ') || 'This person';
}

const employment = (person: PersonFacts): Check => ({
  key: 'PERSON',
  ref: person.id,
  about: 'PERSON',
  outcome: person.gone || !person.active ? 'BLOCK' : 'OK',
  text: person.gone ? `${person.name} no longer works here, so choose somebody else.` : person.active ? `${person.name} is an active employee.` : `${person.name} is not an active employee.`,
  href: `/hr/employees/${person.id}`,
  ...(person.gone ? { final: true } : {}),
});

function timeOff(person: PersonFacts, day: string): Check[] {
  const about = 'PERSON';
  const away: Check[] = person.timeOff
    .filter((time) => onTimeOff(time, day))
    .map((time) => {
      const [from, to] = [yardYmd(time.startDate), yardYmd(time.endDate)];
      return {
        key: 'TIME_OFF',
        ref: time.id,
        about,
        outcome: 'BLOCK',
        text: `${person.name} has approved time off ${from === to ? `on ${dayWords(from)}` : `from ${dayWords(from)} to ${dayWords(to)}`}.`,
        href: `/hr/employees/${person.id}?tab=time-off`,
      };
    });
  if (person.onLeave) away.push({ key: 'ON_LEAVE', ref: person.id, about, outcome: 'BLOCK', text: `${person.name} is on leave.`, href: `/hr/employees/${person.id}` });
  return away.length ? away : [{ key: 'TIME_OFF', ref: person.id, about, outcome: 'OK', text: `${person.name} has no approved time off that day.`, href: null }];
}

/** Hours that overlap stop it, real start to real end, also past midnight and over several days. Hours nobody wrote down only warn. */
export function otherJobs(person: Pick<PersonFacts, 'id' | 'name' | 'otherJobs'>, span: Span): Check[] {
  const about = 'PERSON';
  const near = person.otherJobs.flatMap((job): Check[] => {
    const how = meet(span, job.span);
    if (how === 'APART') return [];
    const hours = hoursWords(job.span, span.from);
    const check = { key: 'OTHER_JOB', ref: job.assignmentId, about, href: `/operations/work-orders/${job.workOrderId}` } as const;
    if (how === 'OVERLAP') return [{ ...check, outcome: 'BLOCK', text: `${person.name} is already on ${job.code} at that time, ${hours}.` }];
    if (how === 'BESIDE') return [{ ...check, outcome: 'OK', text: `${person.name} is also on ${job.code}, ${hours}, which does not overlap.` }];
    const missing = job.span.start && job.span.end ? ' This job has no start or no end time.' : '';
    return [{ ...check, outcome: 'WARNING', text: `${person.name} is also on ${job.code}, ${hours}.${missing} Make sure the two don't overlap.` }];
  });
  return near.length ? near : [{ key: 'OTHER_JOB', ref: person.id, about, outcome: 'OK', text: `${person.name} has no other job that day.`, href: null }];
}

/**
 * A certificate counts as expired when none of the same name is good on that day and the newest one has run out: an old
 * one that was renewed says nothing. The last day still counts.
 */
export function expiredCertificates(certificates: CertificateFact[], day: string) {
  const groups = new Map<string, CertificateFact[]>();
  for (const item of certificates) {
    const label = item.label.trim().toUpperCase();
    groups.set(label, [...(groups.get(label) ?? []), item]);
  }
  return [...groups.values()].flatMap((group) => {
    if (group.some((item) => item.expires && item.expires >= day)) return [];
    const newest = [...group].sort((a, b) => (b.given ?? b.expires ?? '').localeCompare(a.given ?? a.expires ?? ''))[0];
    return newest.expires || newest.expired ? [newest] : [];
  });
}

function certificates(person: PersonFacts, day: string): Check[] {
  const href = `/hr/employees/${person.id}?tab=training`;
  const expired = expiredCertificates(person.certificates, day);
  if (expired.length) {
    return expired.map((item) => ({
      key: 'CERTIFICATE',
      ref: item.id,
      about: 'PERSON',
      outcome: 'BLOCK',
      text: `${person.name}'s certificate "${item.label.trim()}" ${item.expires ? `expired on ${dayWords(item.expires)}` : 'is marked expired'}.`,
      href,
    }));
  }
  const dated = person.certificates.some((item) => item.expires);
  return [
    {
      key: 'CERTIFICATE',
      ref: person.id,
      about: 'PERSON',
      outcome: dated ? 'OK' : 'NOT_CHECKED',
      text: dated ? `None of ${person.name}'s certificates with an end date has expired by that day.` : `No certificate of ${person.name} has an end date on file.`,
      href,
    },
  ];
}

export const personChecks = (person: PersonFacts, day: string, span: Span): Check[] => [employment(person), ...timeOff(person, day), ...otherJobs(person, span), ...certificates(person, day)];

/** Forms due before the work starts. Never a block: the technician files them on site, after being sent there. */
function formsBeforeWork(forms: Array<{ name: string; filed: boolean }> | null): [Outcome, string] {
  if (!forms) return ['NOT_CHECKED', 'Forms due before work are checked once the job is saved.'];
  if (!forms.length) return ['NOT_CHECKED', 'No form is set up as due before work for this job.'];
  const missing = forms.filter((form) => !form.filed).map((form) => form.name);
  return missing.length
    ? ['WARNING', `Still to be sent in before work starts: ${new Intl.ListFormat('en').format(missing)}.`]
    : ['OK', 'The forms due before work are in.'];
}

/** The job itself. While it is still being written on the create form, `id` and `beforeWork` (forms/required-forms) are null. */
export function jobChecks(job: { id: string | null; po: PoState; beforeWork: Array<{ name: string; filed: boolean }> | null }): Check[] {
  const ref = job.id ?? 'NEW';
  const href = job.id ? `/operations/work-orders/${job.id}` : null;
  const check = (key: string, outcome: Outcome, text: string): Check => ({ key, ref, about: 'JOB', outcome, text, href });
  const { po } = job;
  return [
    po.missing
      ? check('CUSTOMER_PO', 'WARNING', 'The customer needs a PO for this job and none is on it yet.')
      : check('CUSTOMER_PO', 'OK', po.number ? `The customer PO is ${po.number}.` : po.received ? 'The customer PO was received.' : 'No customer PO is asked for on this job.'),
    // Nothing says yet which of these a job needs, so they are never "met".
    check('CERTIFICATES_NEEDED', 'NOT_CHECKED', 'Which certificates this job needs is not set up yet.'),
    check('EQUIPMENT_NEEDED', 'NOT_CHECKED', 'Which equipment this job needs is not set up yet.'),
    check('FORMS_BEFORE_WORK', ...formsBeforeWork(job.beforeWork)),
  ];
}

export const noTruck: Check = { key: 'TRUCK', ref: 'NONE', about: 'TRUCK', outcome: 'NOT_CHECKED', text: 'No truck is picked.', href: null };

export const blocksOf = (checks: Check[]) => checks.filter((check) => check.outcome === 'BLOCK');
/** The sentences of the blocks as one text, for a message and for the history. */
export const sentences = (checks: Array<Pick<Check, 'text'>>) => [...new Set(checks.map((check) => check.text))].join(' ');
