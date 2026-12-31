import type { HrPayrollKpi } from "@/lib/hr-api";

export type LeftToDo = {
  step: "Review" | "Export";
  text: string;
  /** The page that solves it. */
  href?: string;
  /** What the link says; "Open" when left out. */
  open?: string;
  /** Solved in this list itself: shows the blocked people. */
  blocked?: boolean;
};

export const people = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;

/** What still has to happen to a pay cycle, in the order it is done. `problems` is what the server says stops the lock. */
export function leftToDo(
  kpi: Pick<HrPayrollKpi, "paidOn" | "people" | "locked" | "canLock" | "statuses" | "payrollApprovedAt" | "missingAdp" | "running">,
  problems: Array<{ id: string; label: string; href: string }>,
): LeftToDo[] {
  if (kpi.paidOn || !(kpi.people || problems.length)) return [];
  const blocked = kpi.statuses.BLOCK ?? 0;
  const exported = kpi.statuses.EXPORTED ?? 0;
  const waiting = kpi.people - exported;
  const list: Array<LeftToDo | false | 0 | null> = [
    ...problems.map(({ id, label, href }): LeftToDo => ({ step: "Review", text: label, ...(id === "document" ? { blocked: true } : { href }) })),
    kpi.people && !kpi.locked && !kpi.payrollApprovedAt && {
      step: "Review",
      text: blocked ? `Approve the payroll total, once ${people(blocked)} ${blocked === 1 ? "is" : "are"} no longer blocked` : "Approve the payroll total",
      ...(blocked ? { blocked: true } : null),
    },
    kpi.canLock && { step: "Review", text: problems.length ? "Lock the cycle, once the problems above are solved" : "Lock the cycle" },
    kpi.missingAdp && {
      step: "Export",
      text: `${people(kpi.missingAdp.people)} ${kpi.missingAdp.people === 1 ? "has no ADP employee ID and is" : "have no ADP employee ID and are"} left out of the export until then. It is entered on each person's edit page`,
      href: `/hr/employees/${kpi.missingAdp.firstEmployeeId}/edit`,
      open: "Open the first one",
    },
    waiting > 0 && {
      step: "Export",
      text: kpi.running ? "Export the file for ADP, once the cycle is over" : exported ? `Export the ${people(waiting)} who ${waiting === 1 ? "is" : "are"} not in a file for ADP yet` : "Export the file for ADP",
    },
  ];
  return list.filter((entry): entry is LeftToDo => Boolean(entry));
}
