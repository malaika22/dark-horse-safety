/**
 * EOD reports: what the client's DAILY ACTIVITY LOG lines say beyond the report header (supp_eod_activity_lines
 * `fields`, title-case or upper-case headers). Fills only empty values, so app edits stay and a second run changes 0:
 *  - submittedAt from SUBMISSION TIME on the report day (yard time);
 *  - notes: END OF DAY NOTES, plus the manager comment and the approval in the format the detail page reads
 *    (---COMMENTS--- / ---ACK--- JSON lines);
 *  - nextDayPlan from NEXT ACTION / HANDOFF TO OPS;
 *  - empty line summaries, built like the client's own (type | customer | purpose | outcome);
 *  - counts of a report whose lines are one form exported twice (same lines in two files): halved once.
 * Lines are never deleted. Not read: the restricted eod_mileage_expenses file.
 */
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

const ALIASES = {
  notes: ['END OF DAY NOTES / FOLLOW-UP'],
  next: ['NEXT ACTION / HANDOFF TO OPS', 'NEXT ACTION / HANDOFF TO OPERATIONS'],
  comment: ['MANAGER COMMENTS / REJECTION REASON', 'MANAGER COMMENTS / REASON FOR REJECTION'],
  decision: ['APPROVAL DECISION'],
  approver: ['APPROVED / REVIEWED BY', 'APPROVED BY'],
  approvalDate: ['APPROVAL DATE'],
  time: ['SUBMISSION TIME'],
  type: ['ACTIVITY TYPE'],
  customer: ['CUSTOMER / COMPANY'],
  purpose: ['PURPOSE OF CONTACT'],
  outcome: ['OUTCOME / OPPORTUNITY', 'OUTCOME / OPPORTUNITY IDENTIFIED'],
};

/** One line's fields with upper-case keys → value of the first alias that has one. */
function field(fields, key) {
  for (const name of ALIASES[key]) if (text(fields[name])) return text(fields[name]);
  return '';
}
const upperKeys = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k.toUpperCase(), v]));
/** "09/10/2026" → "2026-09-10T00:00:00.000Z" (a date-only value, as stored everywhere), else null. */
function usDate(value) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text(value));
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}T00:00:00.000Z` : null;
}
/** "06:34 PM" → "18:34", else null. */
function clock(value) {
  const m = /^(\d{1,2}):(\d{2})\s*([AP])M$/i.exec(text(value));
  return m ? `${String((Number(m[1]) % 12) + (m[3].toUpperCase() === 'P' ? 12 : 0)).padStart(2, '0')}:${m[2]}` : null;
}

/** Report-level values (same on every line: the first given) and per-line summaries. */
function fromLines(lines) {
  const fields = lines.map((l) => upperKeys(l.fields));
  const first = (key) => fields.map((f) => field(f, key)).find(Boolean) || '';
  const decision = first('decision');
  const approver = first('approver');
  const at = usDate(first('approvalDate'));
  const comment = first('comment');
  const notes = [first('notes')];
  if (comment) {
    const said = decision && !/^approved$/i.test(decision) ? `${decision}: ${comment}` : comment;
    notes.push('---COMMENTS---', JSON.stringify({ id: 'gocanvas-approval', author: approver || 'Approver', at: at || '', text: said }));
  }
  if (/^approved$/i.test(decision)) notes.push('---ACK---', JSON.stringify({ by: approver || 'Approver', at: at || '', note: null }));
  return {
    time: clock(first('time')),
    notes: notes.filter(Boolean).join('\n') || null,
    next: first('next') || null,
    summaries: fields.map((f) => ['type', 'customer', 'purpose', 'outcome'].map((k) => field(f, k)).filter(Boolean).join(' | ')),
  };
}

/** Lines that are one form exported twice: every source file holds the same summaries in the same order. */
function exportedTwice(lines) {
  const files = new Map();
  for (const l of lines) files.set(l.file, [...(files.get(l.file) || []), text(l.summary)]);
  const lists = [...files.values()].map((s) => s.join('\u0001'));
  return files.size > 1 && lists.every((s) => s === lists[0]) ? { files: files.size, lines: lines.length / files.size } : null;
}

async function run(prisma) {
  const rows = await prisma.$queryRaw`
    SELECT payload->>'eodReportCode' AS code, payload->>'source_file' AS file, (payload->>'sortOrder')::int AS "sortOrder",
      COALESCE(payload->>'summary', '') AS summary, payload->'fields' AS fields
    FROM "HandoffRecord" WHERE dataset = 'supp_eod_activity_lines'
    ORDER BY 1, 3`;
  const byCode = new Map();
  for (const r of rows) byCode.set(r.code, [...(byCode.get(r.code) || []), r]);
  const counts = { eodSubmitTimesFilled: 0, eodNotesFilled: 0, eodNextDayPlansFilled: 0, eodLineSummariesFilled: 0, eodDoubleExportCountsFixed: 0 };
  for (const [code, lines] of byCode) {
    const v = fromLines(lines);
    if (v.time) {
      counts.eodSubmitTimesFilled += await prisma.$executeRaw`
        UPDATE "EodReport" SET "submittedAt" = (("reportDate"::date + ${v.time}::time) AT TIME ZONE 'America/Chicago' AT TIME ZONE 'UTC'),
          "updatedAt" = now()
        WHERE "reportCode" = ${code} AND "submittedAt" IS NULL AND "reportDate"::time = '00:00'`;
    }
    if (v.notes) {
      counts.eodNotesFilled += await prisma.$executeRaw`
        UPDATE "EodReport" SET notes = ${v.notes}, "updatedAt" = now() WHERE "reportCode" = ${code} AND notes IS NULL`;
    }
    if (v.next) {
      counts.eodNextDayPlansFilled += await prisma.$executeRaw`
        UPDATE "EodReport" SET "nextDayPlan" = ${v.next}, "updatedAt" = now() WHERE "reportCode" = ${code} AND "nextDayPlan" IS NULL`;
    }
    for (const [i, line] of lines.entries()) {
      if (text(line.summary) || !v.summaries[i]) continue;
      counts.eodLineSummariesFilled += await prisma.$executeRaw`
        UPDATE "EodActivityLine" l SET summary = ${v.summaries[i]} FROM "EodReport" r
        WHERE l."eodReportId" = r.id AND r."reportCode" = ${code} AND l."sortOrder" = ${line.sortOrder} AND l.summary = ''`;
    }
    const twice = exportedTwice(lines);
    if (twice) {
      // Only while the count still matches the doubled lines, so it is halved once.
      counts.eodDoubleExportCountsFixed += await prisma.$executeRaw`
        UPDATE "EodReport" SET "activitiesCount" = ${twice.lines}, "callsCount" = "callsCount" / ${twice.files},
          "visitsCount" = "visitsCount" / ${twice.files}, "meetingsCount" = "meetingsCount" / ${twice.files}, "updatedAt" = now()
        WHERE "reportCode" = ${code} AND "activitiesCount" = ${twice.lines * twice.files}`;
    }
  }
  return counts;
}

module.exports = { run, fromLines, exportedTwice };
