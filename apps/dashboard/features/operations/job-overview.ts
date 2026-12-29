import type { BillLine, CrmJobPacket } from "@/lib/crm-api";
import { yardYmd } from "../../lib/yard-time";

export type JobDay = { from: string; to: string; what: string[] };

/** What happened on the job, day by day; things of the same day are told together. Dates are yard days ("2026-09-25"). */
export function jobDates(packet: CrmJobPacket): JobDay[] {
  const forms = packet.forms.flatMap((form) => (form.draft || !form.date ? [] : [yardYmd(form.date)])).sort();
  // A ticket made in the app is billed once the office approved it; the client's own documents carry no status.
  const ticketDays = (statuses: Array<string | null | undefined>) =>
    packet.charges.documents.flatMap((doc) => (doc.date && statuses.includes(doc.status) ? [yardYmd(doc.date)] : [])).sort();
  const billed = ticketDays([null, undefined, "APPROVED", "ADJUSTED"]);
  const sent = ticketDays(["SUBMITTED", "UNDER_REVIEW", "RETURNED"]);
  const made = packet.audit.find((entry) => entry.id === "created")?.at;
  const planned = packet.jobLabel === "SCHEDULED" || !(packet.status === "COMPLETE" || forms.length || packet.timeEntries.length);
  const events: Array<{ from?: string; to?: string; what: string }> = [
    { from: yardYmd(made), what: "Work order made" },
    // A client job without paperwork has only its date: nothing says that the work was done.
    { from: yardYmd(packet.jobDays?.start), to: yardYmd(packet.jobDays?.end), what: planned ? "Planned" : packet.jobLabel === "NO_PAPERWORK" ? "Job date" : "Worked" },
    { from: forms[0], to: forms.at(-1), what: forms.length === 1 ? "1 form filed" : `${forms.length} forms filed` },
    { from: sent[0], to: sent.at(-1), what: sent.length === 1 ? "Ticket sent" : `${sent.length} tickets sent` },
    { from: billed[0], to: billed.at(-1), what: "Billed" },
  ];
  const days: JobDay[] = [];
  for (const { from, to = from, what } of events) {
    if (!from) continue;
    const same = days.find((day) => day.from === from && day.to === to);
    if (same && what === "Job date") continue;
    if (same) same.what.push(what);
    else days.push({ from, to: to!, what: [what] });
  }
  return days.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

export type OverviewLine = BillLine & { document: string; ticketId: string | null };

/** Every billed line with the ticket it is on; in the order of the Billing tab. */
export const billedLines = (packet: CrmJobPacket): OverviewLine[] =>
  packet.charges.documents.flatMap((doc) =>
    doc.lines.map((line) => ({ ...line, document: [doc.name, doc.number].filter(Boolean).join(" "), ticketId: doc.ticketId })),
  );

type Photo = NonNullable<CrmJobPacket["photos"]["items"]>[number];
/** The client numbers pictures as they come in, so the highest number is the newest; there is no date with them. */
const photoNumber = (photo: Photo) => Number(/(\d+)\.\w+(?:\?|$)/.exec(photo.url)?.[1] ?? 0);
/** Pictures of the technicians' training cards say nothing about the job, so they come last. */
const isTrainingCard = (photo: Photo) => /TRAINING VERIFICATION/i.test(photo.columnName ?? "");

export const newestPhotos = (photos: Photo[], count: number) =>
  [...photos].sort((a, b) => Number(isTrainingCard(a)) - Number(isTrainingCard(b)) || photoNumber(b) - photoNumber(a)).slice(0, count);

const TRUCKS = ["TRUCK", "TRUCKS & TRAILERS"];
export type JobAsset = { code: string; type: string | null; model: string | null };

/** The job's equipment, trucks first. An asset that is not in the client's list keeps its number only. */
export function jobAssets(codes: string[], known: JobAsset[]): JobAsset[] {
  const byCode = new Map(known.map((asset) => [asset.code.toUpperCase(), asset]));
  const rank = (asset: JobAsset) => (TRUCKS.includes((asset.type ?? "").toUpperCase()) ? 0 : 1);
  return codes.map((code) => byCode.get(code.toUpperCase()) ?? { code, type: null, model: null }).sort((a, b) => rank(a) - rank(b));
}
