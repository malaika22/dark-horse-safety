import { billedLines, jobAssets, jobDates, newestPhotos } from "../../../apps/dashboard/features/operations/job-overview";

const job = (over: object) =>
  ({ status: "COMPLETE", jobLabel: null, forms: [], timeEntries: [], audit: [], jobDays: null, charges: { documents: [] }, ...over }) as never;
const day = (date: string) => `${date}T00:00:00.000Z`;

describe("what happened on a job", () => {
  it("tells things of the same day together, and orders the days", () => {
    const packet = job({
      audit: [{ id: "created", at: "2026-09-24T19:00:00.000Z" }],
      jobDays: { start: day("2026-09-25"), end: day("2026-09-27"), span: 3 },
      forms: [{ date: day("2026-09-27") }, { date: day("2026-09-25") }, { date: day("2026-09-29"), draft: true }],
      charges: { documents: [{ date: day("2026-09-28") }, { date: null }] },
    });
    expect(jobDates(packet)).toEqual([
      { from: "2026-09-24", to: "2026-09-24", what: ["Work order made"] },
      { from: "2026-09-25", to: "2026-09-27", what: ["Worked", "2 forms filed"] },
      { from: "2026-09-28", to: "2026-09-28", what: ["Billed"] },
    ]);
  });

  it("does not say that a job was worked when nothing shows it", () => {
    const jobDays = { start: day("2026-09-25"), end: day("2026-09-25"), span: 1 };
    const said = (over: object) => jobDates(job({ jobDays, ...over }))[0].what[0];
    expect([said({ jobLabel: "NO_PAPERWORK" }), said({ jobLabel: "SCHEDULED" }), said({ status: "OPEN" }), said({ status: "IN_PROGRESS", timeEntries: [{}] })]).toEqual(["Job date", "Planned", "Planned", "Worked"]);
    // Its date says nothing new when the work order was made that day.
    expect(jobDates(job({ jobDays, jobLabel: "NO_PAPERWORK", audit: [{ id: "created", at: day("2026-09-25") }] }))[0].what).toEqual(["Work order made"]);
    expect(jobDates(job({}))).toEqual([]);
  });
});

it("says a ticket was sent until it is approved, then billed", () => {
  const ticket = (status: string | null, date = "2026-09-28") => ({ status, date: day(date) });
  const said = (...documents: object[]) => jobDates(job({ charges: { documents } })).map((row) => row.what);
  expect(said(ticket("SUBMITTED"))).toEqual([["Ticket sent"]]);
  expect(said(ticket("APPROVED"))).toEqual([["Billed"]]);
  expect(said(ticket("APPROVED"), ticket("RETURNED"), ticket("SUBMITTED"))).toEqual([["2 tickets sent", "Billed"]]);
  expect(said(ticket("CANCELLED"))).toEqual([]);
  // The client's own documents have no status.
  expect(said(ticket(null))).toEqual([["Billed"]]);
});

it("names the ticket of every billed line", () => {
  const documents = [{ name: "Sales ticket", number: "101", ticketId: "t1", lines: [{ item: "A" }, { item: "B" }] }, { name: "Cash sale", number: null, ticketId: null, lines: [{ item: "C" }] }];
  expect(billedLines(job({ charges: { documents } })).map((line) => [line.item, line.document, line.ticketId])).toEqual([
    ["A", "Sales ticket 101", "t1"],
    ["B", "Sales ticket 101", "t1"],
    ["C", "Cash sale", null],
  ]);
});

it("shows the newest photos first and training cards last", () => {
  const photo = (n: number, columnName: string | null = null) => ({ url: `https://files.test/media/${n}.jpg`, kind: null, formName: null, columnName });
  expect(newestPhotos([photo(9), photo(200, "TRAINING VERIFICATION"), photo(101), photo(20)], 3).map((p) => p.url.match(/\d+/)![0])).toEqual(["101", "20", "9"]);
});

it("lists trucks before other equipment and keeps unknown numbers", () => {
  const known = [{ code: "QA-1", type: "GAS DETECTION", model: "Four gas" }, { code: "QA-2", type: "TRUCK", model: null }];
  expect(jobAssets(["qa-1", "QA-9", "QA-2"], known).map((asset) => [asset.code, asset.type])).toEqual([["QA-2", "TRUCK"], ["QA-1", "GAS DETECTION"], ["QA-9", null]]);
});
