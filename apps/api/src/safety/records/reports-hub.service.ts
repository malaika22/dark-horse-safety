import { Injectable, NotFoundException } from '@nestjs/common';
import { failureDetail, hubSeed, reportDocument, runSeed, type HubReport, type HubRun } from './reports-hub.data';
import { handoffReportDocument } from './reports-handoff.loader';
import { registerArray } from './safety-store';
import { dayLabel, stamp, today } from './safety-input';

let catalogue = hubSeed();
let runs = runSeed();
registerArray('report-hub', () => catalogue, (rows) => (catalogue = rows));
registerArray('report-run', () => runs, (rows) => (runs = rows));

function text(value: string | null | undefined) {
  return (value ?? '').toLowerCase();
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
      if (sort === 'last') return a.lastRun.localeCompare(b.lastRun);
      return a.nextRun.localeCompare(b.nextRun);
    });
    return {
      summary: {
        catalogue: catalogue.length,
        operational: 8,
        compliance: 14,
        due: 2,
        dueMeta: 'ISN JUN 15 · VERIFORCE JUN 20',
        failed: 4,
        failedMeta: 'RUNS · 30 DAYS · 1 STILL FAILING',
        lastRun: 'JUN 13',
        lastRunMeta: 'OPS SUMMARY · 06:00',
      },
      items,
      total: items.length,
    };
  }

  report(id: string, scope?: string) {
    const hub = catalogue.find((item) => item.id === id);
    const fromHandoff = handoffReportDocument(id, scope);
    if (fromHandoff) return { ...fromHandoff, hub };
    const doc = reportDocument(id, scope);
    if (doc && hubSeed().some((item) => item.id === id)) return { ...doc, hub };
    if (!hub) throw new NotFoundException('Report not found');
    return {
      id,
      title: hub.name,
      kicker: `${hub.category} · ${hub.cadence}`,
      period: `LAST RUN ${hub.lastRun} · NEXT ${hub.nextRun}`,
      generated: 'SAVED FROM THE REPORT BUILDER',
      code: id,
      scopes: [hub.category, hub.cadence, 'ADMIN ONLY'],
      kpis: [{ label: 'STATUS', value: hub.status }, { label: 'FORMAT', value: hub.format }],
      columns: ['FIELD', 'VALUE'],
      rows: [
        { cells: [{ text: 'GOES TO' }, { text: hub.goesTo }] },
        { cells: [{ text: 'RECIPIENTS' }, { text: hub.recipients.join(' · ') || 'NONE' }] },
      ],
      source: `CUSTOM REPORT ${id} · ${hub.name}`,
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
      summary: { total: 47, delivered: 43, failed: 4, cycle: 12 },
      items,
      total: items.length,
    };
  }

  run(id: string) {
    if (id === 'RUN-0608-FLT' || id === 'RPT-07') return { ...failureDetail, reportId: 'RPT-07' };
    const row = runs.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Run not found');
    return {
      ...failureDetail,
      id: row.id,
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
    hub.lastRun = dayLabel(today());
    const created: HubRun = {
      id: `RUN-${Date.now()}`,
      date: hub.lastRun,
      time: stamp().split(', ')[1],
      report: hub.name,
      reportId: hub.id,
      period: 'CURRENT',
      triggeredBy: `MANUAL · ${actor}`,
      format: hub.format,
      rows: '—',
      status: 'GENERATING',
      delivery: '—',
    };
    runs = [created, ...runs];
    return { run: created, report: this.report(id) };
  }

  schedule(id: string, body: { recipients?: string[]; cadence?: string; format?: string; paused?: boolean }) {
    const hub = this.find(id);
    if (body.cadence) hub.cadence = body.cadence;
    if (body.format) hub.format = body.format;
    if (body.recipients) hub.recipients = body.recipients;
    if (typeof body.paused === 'boolean') hub.paused = body.paused;
    return hub;
  }

  saveCustom(body: { name?: string; category?: string; base?: string }, actor: string) {
    const id = `RPT-${30 + catalogue.length}`;
    const created: HubReport = {
      id,
      name: body.name || 'CUSTOM REPORT',
      category: body.category || 'PAYROLL',
      cadence: 'ON DEMAND',
      lastRun: 'NEVER',
      nextRun: '—',
      goesTo: 'ADMIN ONLY',
      format: 'CSV',
      status: 'DRAFT',
      recipients: [actor],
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
