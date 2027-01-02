import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { FAILURE_CASES, hubSeed, type HubReport, type HubRun } from './reports-hub.data';
import { handoffReportDocument } from './reports-handoff.loader';
import { registerArray } from './safety-store';
import { dayLabel, nextId, required, stamp, today } from './safety-input';

const CADENCES = ['DAILY', 'WEEKLY', 'BI-WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL', 'PER PAY CYCLE', 'ON CYCLE CLOSE', 'ON DEMAND'];
const FORMATS = ['PDF', 'EXCEL', 'XLSX', 'CSV'];
const CATEGORIES = ['PAYROLL', 'BILLING', 'SAFETY', 'OPERATIONS', 'CRM', 'HR', 'FLEET', 'FINANCE'];
const ACCESS = ['ADMIN ONLY', 'ADMIN + LEADERSHIP', 'ALL ROLES'];

function oneOf(value: string | undefined, label: string, options: string[]) {
  if (value && !options.includes(value)) throw new BadRequestException(`${label} must be one of: ${options.join(', ')}.`);
}

let catalogue = hubSeed();
let runs: HubRun[] = [];

/** The reports worked out from the app's own records. The rest show the client's file, which never changes, so there is nothing to send. */
export const LIVE_REPORTS = ['RPT-15', 'RPT-16'];
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const dayWithYear = (day: string) => `${dayLabel(day)}, ${day.slice(0, 4)}`;

/** The schedules that go out by themselves. */
export const scheduledReports = () => catalogue.filter((row) => LIVE_REPORTS.includes(row.id) && !row.paused && row.recipients.some((to) => EMAIL.test(to)));
export const emailsOf = (row: HubReport) => row.recipients.filter((to) => EMAIL.test(to));
export function setNextRun(row: HubReport, day: string | null) {
  row.nextRunOn = day;
  row.nextRun = day ? dayWithYear(day) : '—';
}
export function addScheduledRun(row: HubReport, run: Pick<HubRun, 'period' | 'rows' | 'status' | 'delivery' | 'message'>) {
  row.lastRun = dayWithYear(today());
  runs = [{ id: `RUN-${Date.now()}-${row.id}`, date: row.lastRun, time: stamp().split(', ')[1], report: row.name, reportId: row.id, triggeredBy: 'AUTO · SCHEDULE', format: row.format, ...run }, ...runs];
}
registerArray('report-hub', () => catalogue, (rows) => (catalogue = rows));
registerArray('report-run', () => runs, (rows) => (runs = rows));

function text(value: string | null | undefined) {
  return (value ?? '').toLowerCase();
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** 'JUN 13' or 'FEB 1, 2027' -> sortable number; null for '—' / 'NEVER'. Labels without a year are 2026, the seed year. */
export function dayValue(label: string) {
  const match = /^([A-Z]{3}) (\d{1,2})(?:, (\d{4}))?$/.exec(label);
  if (!match || !MONTHS.includes(match[1])) return null;
  return Date.UTC(Number(match[3] ?? 2026), MONTHS.indexOf(match[1]), Number(match[2]));
}

function byDay(a: string, b: string, direction: 1 | -1) {
  const x = dayValue(a);
  const y = dayValue(b);
  if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
  return (x - y) * direction;
}

@Injectable()
export class ReportsHubService {
  hub(query: Record<string, string | undefined>) {
    const q = text(query.q);
    let items = catalogue.filter((row) => {
      if (query.category && query.category !== 'ALL' && row.category !== query.category) return false;
      if (query.cadence && query.cadence !== 'ALL' && row.cadence !== query.cadence) return false;
      if (query.status && query.status !== 'ALL' && row.status !== query.status) return false;
      if (query.goesTo && query.goesTo !== 'ALL' && !text(row.goesTo).includes(text(query.goesTo))) return false;
      if (query.recipients === 'NONE' && row.recipients.length > 0) return false;
      if (query.recipients === 'SET' && row.recipients.length === 0) return false;
      if (!q) return true;
      return text([row.id, row.name, row.category, row.goesTo].join(' ')).includes(q);
    });
    const sort = query.sort ?? 'next';
    items = [...items].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'category') return a.category.localeCompare(b.category);
      if (sort === 'status') return a.status.localeCompare(b.status);
      if (sort === 'last') return byDay(a.lastRun, b.lastRun, -1);
      return byDay(a.nextRun, b.nextRun, 1);
    });
    const compliance = catalogue.filter((row) => row.category === 'SAFETY').length;
    const due = catalogue.filter((row) => row.status === 'DUE THIS CYCLE');
    const stillFailing = catalogue.filter((row) => row.status === 'FAILED').length;
    const latest = runs[0];
    return {
      summary: {
        catalogue: catalogue.length,
        operational: catalogue.length - compliance,
        compliance,
        due: due.length,
        dueMeta: due.map((row) => `${row.name} ${row.nextRun}`).join(' · '),
        failed: runs.filter((row) => row.status === 'FAILED').length,
        failedMeta: `FAILED RUNS · ${stillFailing} STILL FAILING`,
        lastRun: latest?.date ?? '—',
        lastRunMeta: latest ? `${latest.report} · ${latest.time}` : '',
      },
      items: items.map((row) => ({ ...row, live: LIVE_REPORTS.includes(row.id) })),
      total: items.length,
    };
  }

  /** Reports overview: the real catalogue grouped by category, with each report's latest run (runs are newest first). */
  overview() {
    const latest = (id: string) => runs.find((row) => row.reportId === id);
    const categories = [...new Set(catalogue.map((row) => row.category))];
    const failing = catalogue.filter((row) => latest(row.id)?.status === 'FAILED' || row.status === 'DUE THIS CYCLE');
    return {
      summary: {
        catalogue: catalogue.length,
        groups: categories.length,
        delivered: runs.filter((row) => row.status === 'READY').length,
        due: catalogue.filter((row) => row.status === 'DUE THIS CYCLE').length,
        failed: runs.filter((row) => row.status === 'FAILED').length,
      },
      groups: categories.map((name) => ({
        name,
        rows: catalogue
          .filter((row) => row.category === name)
          .map((row) => ({ id: row.id, name: row.name, cadence: row.cadence, lastRun: row.lastRun, to: row.goesTo, status: latest(row.id)?.status ?? 'NEVER RUN' })),
      })),
      attention: failing.map((row) => ({ id: row.id, name: row.name, meta: `LAST RUN ${row.lastRun} · NEXT ${row.nextRun}`, status: latest(row.id)?.status === 'FAILED' ? 'FAILED' : 'DUE' })),
      scheduled: catalogue
        .filter((row) => row.nextRun !== '—' && !row.paused)
        .sort((a, b) => byDay(a.nextRun, b.nextRun, 1))
        .map((row) => ({ name: `${row.name} · ${row.cadence}`, meta: `${row.nextRun} · TO ${row.goesTo}` })),
    };
  }

  report(id: string, scope?: string) {
    const hub = catalogue.find((item) => item.id === id);
    const fromHandoff = handoffReportDocument(id, scope);
    if (fromHandoff) return { ...fromHandoff, hub };
    if (!hub) throw new NotFoundException('Report not found');
    return {
      id,
      title: hub.name,
      kicker: `${hub.category} · ${hub.cadence}`,
      period: `LAST RUN ${hub.lastRun} · NEXT ${hub.nextRun}`,
      generated: hub.base ? 'SAVED FROM THE REPORT BUILDER' : 'REPORT SETTINGS',
      code: id,
      scopes: [hub.category, hub.cadence, hub.goesTo],
      kpis: [{ label: 'STATUS', value: hub.status }, { label: 'FORMAT', value: hub.format }],
      columns: ['FIELD', 'VALUE'],
      rows: [
        ...(hub.base ? [{ cells: [{ text: 'BASED ON' }, { text: hub.base }] }] : []),
        ...(hub.columns?.length ? [{ cells: [{ text: 'COLUMNS' }, { text: hub.columns.join(' · ') }] }] : []),
        ...(hub.filters?.length ? [{ cells: [{ text: 'FILTERS' }, { text: hub.filters.join(' · ') }] }] : []),
        { cells: [{ text: 'GOES TO' }, { text: hub.goesTo }] },
        { cells: [{ text: 'RECIPIENTS' }, { text: hub.recipients.join(' · ') || 'NONE' }] },
      ],
      source: `REPORT ${id} · ${hub.name}`,
      hub,
    };
  }

  runs(query: Record<string, string | undefined>) {
    const q = text(query.q);
    let items = runs.filter((row) => {
      if (query.status && query.status !== 'ALL' && row.status !== query.status) return false;
      if (query.report && query.report !== 'ALL' && row.reportId !== query.report) return false;
      if (query.triggered === 'AUTO' && !row.triggeredBy.startsWith('AUTO')) return false;
      if (query.triggered === 'MANUAL' && !row.triggeredBy.startsWith('MANUAL')) return false;
      if (!q) return true;
      return text([row.report, row.reportId, row.period, row.status].join(' ')).includes(q);
    });
    if (query.sort === 'oldest') items = [...items].reverse();
    return {
      summary: {
        total: runs.length,
        delivered: runs.filter((row) => row.status === 'READY').length,
        failed: runs.filter((row) => row.status === 'FAILED').length,
        generating: runs.filter((row) => row.status === 'GENERATING').length,
      },
      items,
      total: items.length,
    };
  }

  run(id: string) {
    const row = runs.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Run not found');
    return {
      id: row.id,
      code: '—',
      message: row.message ?? 'NO FAILURE DETAIL WAS RECORDED FOR THIS RUN.',
      affected: [],
      attempts: [],
      steps: [],
      cases: FAILURE_CASES,
      reportId: row.reportId,
      title: `REPORT RUN · ${row.reportId} · ${row.report}`,
      meta: `${row.status} · ${row.date} · ${row.time}`,
      report: `${row.report} · ${row.reportId}`,
      period: row.period,
      triggeredBy: row.triggeredBy,
    };
  }

  generate(id: string, actor: string) {
    const hub = this.find(id);
    const day = today();
    hub.lastRun = `${dayLabel(day)}, ${day.slice(0, 4)}`;
    const report = this.report(id);
    const created: HubRun = {
      id: `RUN-${Date.now()}`,
      date: hub.lastRun,
      time: stamp().split(', ')[1],
      report: hub.name,
      reportId: hub.id,
      period: 'CURRENT',
      triggeredBy: `MANUAL · ${actor}`,
      format: hub.format,
      // Reports build synchronously, so a manual run is ready as soon as it's created.
      rows: String(report.rows?.length ?? 0),
      status: 'READY',
      delivery: 'PREVIEW IN APP',
    };
    runs = [created, ...runs];
    return { run: created, report };
  }

  schedule(id: string, body: { recipients?: string[]; cadence?: string; format?: string; paused?: boolean }) {
    const hub = this.find(id);
    oneOf(body.cadence, 'Cadence', CADENCES);
    oneOf(body.format, 'Format', FORMATS);
    if (!LIVE_REPORTS.includes(id))
      throw new BadRequestException("This report shows the client's file, which doesn't change, so it can't be sent on a schedule yet.");
    const wrong = (body.recipients ?? []).map((item) => item.trim()).find((item) => item && !EMAIL.test(item));
    if (wrong) throw new BadRequestException(`"${wrong}" is not an email address.`);
    if (body.cadence === 'ON CYCLE CLOSE') throw new BadRequestException('Pick PER PAY CYCLE: it goes out the day after the cycle ends.');
    if (body.cadence) hub.cadence = body.cadence;
    if (body.format) hub.format = body.format;
    if (body.recipients) hub.recipients = [...new Set(body.recipients.map((item) => item.trim()).filter(Boolean))];
    if (typeof body.paused === 'boolean') hub.paused = body.paused;
    return hub;
  }

  saveCustom(body: { name?: string; category?: string; base?: string; columns?: string[]; filters?: string[]; access?: string }, actor: string) {
    const name = required(body.name, 'Report name', 120);
    oneOf(body.category, 'Category', CATEGORIES);
    oneOf(body.access, 'Access', ACCESS);
    if (body.base && !catalogue.some((row) => row.id === body.base)) throw new BadRequestException('Pick the report to start from.');
    if (body.columns && !body.columns.length) throw new BadRequestException('Pick at least one column.');
    const id = nextId('RPT-', catalogue.map((row) => row.id), 30);
    const created: HubReport = {
      id,
      name,
      category: body.category || 'PAYROLL',
      cadence: 'ON DEMAND',
      lastRun: 'NEVER',
      nextRun: '—',
      goesTo: body.access || 'ADMIN ONLY',
      format: 'CSV',
      status: 'DRAFT',
      recipients: [actor],
      base: body.base,
      columns: body.columns,
      filters: body.filters,
    };
    catalogue = [created, ...catalogue];
    return created;
  }

  private find(id: string) {
    const hub = catalogue.find((item) => item.id === id);
    if (!hub) throw new NotFoundException('Report not found');
    return hub;
  }
}
