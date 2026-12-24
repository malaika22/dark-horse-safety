import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import type { BbsRecord, IncidentRecord } from './safety-records.data';
import type { AuditRecord } from './safety-ops.data';
import type { PermitRecord } from './permits.data';

type Photo = { url: string; kind?: string; columnName?: string; name?: string };
type HandoffFile = {
  permits?: PermitRecord[];
  incidents?: Array<Record<string, unknown>>;
  observations?: Array<Record<string, unknown>>;
  audits?: Array<Record<string, unknown>>;
};

let cached: HandoffFile | null | undefined;

function load(): HandoffFile | null {
  if (cached !== undefined) return cached;
  const found = [
    join(process.cwd(), 'src', 'safety', 'records', 'handoff-safety.seed.json'),
    join(__dirname, 'handoff-safety.seed.json'),
  ].find((file) => existsSync(file));
  cached = found ? (JSON.parse(readFileSync(found, 'utf8')) as HandoffFile) : null;
  return cached;
}

function monthLabel(iso: unknown) {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return String(iso || '');
  const names = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${names[Number(match[2]) - 1] || match[2]} ${Number(match[3])}`;
}

function shortName(name: unknown) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'UNASSIGNED';
  if (parts.length === 1) return parts[0].toUpperCase();
  return `${parts[0][0]}. ${parts[parts.length - 1]}`.toUpperCase();
}

function photoCards(list: unknown) {
  if (!Array.isArray(list)) return [];
  return list.map((item) => {
    const photo = item as Photo;
    return { name: photo.name || photo.columnName || 'PHOTO', meta: photo.columnName || photo.kind || 'HANDOFF', url: photo.url };
  });
}

export function handoffPermits(): PermitRecord[] {
  return load()?.permits ?? [];
}

export function handoffIncidents(): IncidentRecord[] {
  return (load()?.incidents ?? []).map((row) => {
    const id = String(row.id);
    const gps = row.latitude != null && row.longitude != null ? `${row.latitude}, ${row.longitude}` : '—';
    return {
      id,
      location: String(row.location || row.customer || 'FIELD'),
      well: String(row.location || '—'),
      customer: String(row.customer || '—'),
      type: String(row.type || 'INCIDENT'),
      date: monthLabel(row.date),
      severity: row.hospitalized ? 'HIGH' : 'MEDIUM',
      investigator: row.investigator ? shortName(row.investigator) : '—',
      rootCause: String(row.rootCause || '—'),
      action: String(row.corrective || '—'),
      status: 'RECORDED',
      open: false,
      nearMiss: Boolean(row.nearMiss),
      recordable: false,
      overdue: false,
      daysOpen: 0,
      detail: {
        headline: String(row.description || row.type || id),
        when: String(row.reported || row.date || ''),
        where: String(row.location || row.customer || ''),
        who: String(row.employee || ''),
        what: String(row.description || ''),
        immediateAction: String(row.corrective || ''),
        summary: [
          { label: 'TYPE', value: String(row.type || '') },
          { label: 'CUSTOMER', value: String(row.customer || '—') },
          { label: 'INVESTIGATOR', value: `${shortName(row.investigator)} · DUE —` },
          { label: 'SOURCE', value: String(row.sourceForm || 'HANDOFF') },
        ],
        people: row.employee ? [{ name: String(row.employee), role: 'EMPLOYEE' }] : [],
        witnesses: [],
        facility: row.bodyPart ? [{ label: 'BODY PART', value: String(row.bodyPart) }] : [],
        timeline: [{ time: monthLabel(row.date), text: String(row.description || 'Reported on the form') }],
        findings: row.rootCause ? [{ text: String(row.rootCause), note: 'FROM THE SUBMITTED FORM', tone: 'warning' }] : [],
        actions: row.corrective ? [{ code: id, text: String(row.corrective), meta: shortName(row.employee), status: 'RECORDED' }] : [],
        rootCauseNote: String(row.rootCause || 'No root cause was written on the form.'),
        photos: photoCards(row.photos),
        documents: [],
        equipment: [],
        gps,
        osha: {
          banner: 'The source form did not mark this OSHA recordable.',
          recordable: 'UNKNOWN',
          caseNumber: id,
          outcome: String(row.type || ''),
          daysAway: 0,
          daysRestricted: 0,
          log: [],
          report: [],
          amendments: [],
        },
        audit: [{ text: 'LOADED FROM THE CLIENT HANDOFF', meta: String(row.sourceForm || ''), badge: 'HANDOFF' }],
      },
    };
  });
}

export function handoffObservations(): BbsRecord[] {
  return (load()?.observations ?? []).map((row) => {
    const atRisk = String(row.classification || '').toUpperCase() === 'AT-RISK';
    const labels = (Array.isArray(row.atRisk) ? row.atRisk : []).map((item) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object') return String((item as { item?: string; name?: string }).item || (item as { name?: string }).name || '');
      return '';
    }).filter(Boolean);
    const rows = (labels.length ? labels : ['OBSERVATION']).map((label) => ({
      label: label.toUpperCase(),
      result: (atRisk ? 'AT-RISK' : 'PASS') as 'AT-RISK' | 'PASS' | 'N/A',
    }));
    return {
      id: String(row.id),
      atRisk,
      technician: shortName(row.observer),
      truck: '',
      observer: shortName(row.observer),
      date: monthLabel(row.date),
      well: String(row.location || row.customer || '—'),
      behavior: String(row.type || row.job || 'OBSERVATION'),
      followUp: atRisk ? 'COACHING' : 'NONE',
      followStatus: atRisk ? 'OPEN' : 'NONE',
      status: atRisk ? 'AT-RISK' : 'SAFE',
      closed: !atRisk,
      retrain: false,
      items: rows.length,
      pass: atRisk ? 0 : rows.length,
      atRiskCount: atRisk ? rows.length : 0,
      na: 0,
      scorecard: [{ group: String(row.job || 'OBSERVATION'), rows }],
      follow: {
        type: atRisk ? 'COACHING' : 'NONE',
        assignedTo: shortName(row.observer),
        dueDate: monthLabel(row.date),
        note: String(row.comments || ''),
      },
      linked: row.customer ? [{ label: String(row.customer), meta: String(row.location || ''), badge: atRisk ? 'OPEN' : 'SAFE' }] : [],
      photos: photoCards(row.photos),
      gps: row.latitude != null && row.longitude != null ? `${row.latitude}, ${row.longitude}` : '—',
      comment: String(row.comments || ''),
    };
  });
}

export function handoffAudits(): AuditRecord[] {
  return (load()?.audits ?? []).map((row) => {
    const findings = Array.isArray(row.findings) ? row.findings : [];
    const open = findings.filter((item) => String((item as { answer?: string }).answer || '').toUpperCase() === 'NO').length;
    const status = String(row.status || '').toUpperCase();
    const closed = status.includes('NO ISSUE') || open === 0;
    const photos = photoCards(row.photos);
    return {
      id: String(row.id),
      name: String(row.sourceForm || row.id),
      type: String(row.scope || 'internal').toUpperCase() === 'INTERNAL' ? 'INTERNAL' : 'CUSTOMER',
      auditor: shortName(row.auditor),
      date: monthLabel(row.date),
      dateOn: String(row.date || ''),
      scope: String(row.location || row.scope || ''),
      findings: findings.length,
      open: closed ? 0 : open || findings.length,
      status: closed ? 'CLOSED' : 'OPEN',
      overdue: false,
      items: findings.map((item, index) => {
        const finding = item as { question?: string; text?: string; answer?: string };
        const answer = String(finding.answer || '').toUpperCase();
        return {
          id: `F-${index + 1}`,
          text: String(finding.question || finding.text || 'FINDING'),
          clause: '',
          severity: answer === 'NO' ? 'MAJOR' : 'MINOR',
          owner: shortName(row.auditor),
          due: monthLabel(row.date),
          status: answer === 'NO' ? 'OPEN' : 'CLOSED',
        };
      }),
      photos: photos.map((photo) => ({ url: photo.url || '', name: photo.name, columnName: photo.meta })),
    };
  });
}
