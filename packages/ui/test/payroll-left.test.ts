import { leftToDo } from "../../../apps/dashboard/features/hr/payroll-left";

type Kpi = Parameters<typeof leftToDo>[0];
const cycle = (over: Partial<Kpi> = {}): Kpi => ({ paidOn: null, people: 2, locked: false, canLock: true, statuses: { READY: 2 }, payrollApprovedAt: null, missingAdp: null, running: false, ...over });
const said = (kpi: Kpi, problems: Parameters<typeof leftToDo>[1] = []) => leftToDo(kpi, problems).map(({ step, text }) => `${step}: ${text}`);

describe("what is left to do in a pay cycle", () => {
  it("is approving, locking and exporting, each until it is done", () => {
    expect(said(cycle())).toEqual(["Review: Approve the payroll total", "Review: Lock the cycle", "Export: Export the file for ADP"]);
    expect(said(cycle({ payrollApprovedAt: "2026-10-20" }))).toEqual(["Review: Lock the cycle", "Export: Export the file for ADP"]);
    // A locked cycle can't be approved any more, and is not locked again.
    expect(said(cycle({ locked: true, canLock: false }))).toEqual(["Export: Export the file for ADP"]);
    expect(said(cycle({ locked: true, canLock: false, statuses: { EXPORTED: 2 } }))).toEqual([]);
    expect(said(cycle({ locked: true, canLock: false, running: true }))).toEqual(["Export: Export the file for ADP, once the cycle is over"]);
    // The first file left somebody out.
    expect(said(cycle({ locked: true, canLock: false, statuses: { EXPORTED: 1, REVIEW: 1 } }))).toEqual(["Export: Export the 1 person who is not in a file for ADP yet"]);
  });

  it("starts with what stops the lock, and says who is still blocked", () => {
    const problems = [
      { id: "approval", label: "2 time entries are not approved", href: "/hr/time-entries?cycle=c1&status=TO_APPROVE" },
      { id: "document", label: "1 time entry is marked with a missing form", href: "/hr/payroll?cycle=c1&status=BLOCK" },
    ];
    const left = leftToDo(cycle({ statuses: { BLOCK: 1, READY: 1 } }), problems);
    expect(left.map(({ text }) => text)).toEqual([
      "2 time entries are not approved",
      "1 time entry is marked with a missing form",
      "Approve the payroll total, once 1 person is no longer blocked",
      "Lock the cycle, once the problems above are solved",
      "Export the file for ADP",
    ]);
    expect(left.map(({ href, blocked }) => href ?? blocked ?? null)).toEqual([problems[0]!.href, true, true, null, null]);
  });

  it("names the missing ADP numbers", () => {
    const [first] = leftToDo(cycle({ locked: true, canLock: false, missingAdp: { people: 2, firstEmployeeId: "e1" } }), []);
    expect(first).toMatchObject({ step: "Export", href: "/hr/employees/e1/edit" });
    expect(first!.text).toMatch(/^2 people have no ADP employee ID and are left out/);
  });

  it("is nothing for a paid cycle or one without anybody, but time nobody approved still counts", () => {
    expect(said(cycle({ paidOn: "2026-09-25", statuses: { PAID: 2 }, canLock: false }))).toEqual([]);
    expect(said(cycle({ people: 0, statuses: {} }))).toEqual([]);
    expect(said(cycle({ people: 0, statuses: {} }), [{ id: "approval", label: "1 time entry is not approved", href: "/x" }])).toEqual(["Review: 1 time entry is not approved", "Review: Lock the cycle, once the problems above are solved"]);
  });
});
