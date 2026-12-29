"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DashboardPanel, DashboardToolbarButton, useConfirm, type DashboardBadgeVariant, type DashboardMenuItem } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { hrApi, type HrEmployeeDetail } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { EmployeeAccess } from "@/features/hr/employee-access";
import { OffboardingChecklistModal, TerminationConfirmModal } from "@/features/hr/employee-offboarding-modals";
import { PayTab } from "@/features/hr/employee-pay-tab";
import { EquipmentTab, FormsTab, HistoryTab, OverviewTab, TicketsTab, TimeOffTab, TimeTab, TrainingTab, WorkTab } from "@/features/hr/employee-tabs";
import { employeeListParams } from "@/features/hr/employees-page";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { MoreMenu } from "@/features/records/more-menu";
import { EmptyLine, RecordHeader, RecordLink, RecordPanel, type Fact } from "@/features/records/record-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";

/** The list the user came from (its filters and sort), for Previous / Next: up to 200 rows. */
export function neighborListParams() {
  const back = listBackHref("/hr/employees");
  const search = back.includes("?") ? back.slice(back.indexOf("?")) : "";
  return { ...employeeListParams(search), page: 1, pageSize: 200 };
}

const STATUS: Record<string, { label: string; variant: DashboardBadgeVariant }> = {
  ACTIVE: { label: "Active", variant: "success" },
  NEED_REVIEW: { label: "Needs review", variant: "warning" },
  OFFLINE: { label: "Offline", variant: "offline" },
  NO_RECENT_PAYCHECK: { label: "No recent paycheck", variant: "neutral" },
};

/** The status in words. People who are not on the payroll have no working status of their own: every import is "active". */
function statusOf(person: HrEmployeeDetail) {
  if (person.archivedAt) return { label: "Archived", variant: "neutral" as const };
  if (person.code.startsWith("EXT-")) return { label: "Outside trainee", variant: "neutral" as const };
  if (person.terminatedAt) return { label: "Employment ended", variant: "neutral" as const };
  if (person.code.startsWith("TRN-")) return { label: "Not on payroll", variant: "neutral" as const };
  return STATUS[person.status] ?? { label: person.status.replace(/_/g, " "), variant: "neutral" as const };
}

function keyFacts(person: HrEmployeeDetail): Fact[] {
  // "External trainee" is what the badge says; the company is what tells them apart.
  if (person.code.startsWith("EXT-")) return [{ label: "Company", value: person.company }];
  const { supervisor, truck, payrollProfile: payroll } = person;
  return [
    { label: "Role", value: person.roleTitle },
    { label: "Department", value: payroll?.department },
    { label: "Supervisor", value: supervisor ? <RecordLink href={supervisor.id ? `/hr/employees/${supervisor.id}` : null}>{supervisor.name}</RecordLink> : null },
    { label: "Truck", value: truck ? <RecordLink href={`/fleet/trucks/${truck.id}`}>{truck.name}</RecordLink> : null },
    { label: "Hire date", value: person.hireDate ? formatYardDate(person.hireDate) : null },
  ];
}

export function EmployeeDetailPage({ employeeId }: { employeeId: string }) {
  const router = useRouter();
  const printAsked = useSearchParams().get("print") === "1";
  const { user } = useSession();
  const role = user?.role?.toUpperCase() ?? "";
  const isAdmin = role === "ADMIN";
  const [tab, setTab] = useRecordTab();
  const { askPrompt, dialogs } = useCrmDialogs();
  const [confirm, confirmDialog] = useConfirm();
  const [person, setPerson] = React.useState<HrEmployeeDetail | null>(null);
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  const [version, setVersion] = React.useState(0);
  const [neighbors, setNeighbors] = React.useState<string[]>([]);
  const [modal, setModal] = React.useState<"offboard" | "terminate" | null>(null);
  // Read again on closing: opening the checklist has already changed the person's status.
  const closeModal = React.useCallback(() => {
    setModal(null);
    setVersion((v) => v + 1);
  }, []);

  useSetHeaderBreadcrumb(person ? `Employees / ${person.name}` : "Employees / Detail");

  const reload = () => {
    setError(null);
    setVersion((v) => v + 1);
  };

  // A reload keeps the page (and the open tab) on screen until the new data is in.
  React.useEffect(() => {
    let live = true;
    hrApi
      .getEmployee(employeeId)
      .then((res) => live && setPerson(res.data))
      .catch((err: unknown) => {
        if (!live) return;
        toastApiError(err);
        setError({ message: err instanceof Error ? err.message : "Failed to load this employee", missing: err instanceof ApiError && err.status === 404 });
      });
    return () => {
      live = false;
    };
  }, [employeeId, version]);

  // Previous / Next are extra: without the list the page simply has none.
  React.useEffect(() => {
    let live = true;
    hrApi
      .listEmployees(neighborListParams())
      .then((res) => live && setNeighbors(res.data.items.map((item) => item.id)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [employeeId]);

  // "Print Profile" on the Employees list opens this page with ?print=1; printing takes it out of the address.
  const loaded = Boolean(person);
  React.useEffect(() => {
    if (!loaded || !printAsked) return;
    const done = () => router.replace(`/hr/employees/${employeeId}`);
    window.addEventListener("afterprint", done);
    const timer = window.setTimeout(() => window.print(), 600);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", done);
    };
  }, [loaded, printAsked, employeeId, router]);

  if (!person) {
    return (
      <OpsDetailStateGate
        loading={!error}
        error={error?.message}
        errorTitle={error?.missing ? "Employee not found" : undefined}
        backHref={error?.missing ? listBackHref("/hr/employees") : undefined}
        onRetry={error?.missing ? undefined : reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }

  // Changes are for admins and supervisors (the API refuses others); an archived record is read-only.
  const canManage = ["ADMIN", "SUPERVISOR"].includes(role) && !person.archivedAt;
  // Only someone who works here can be offboarded: not a trainee from outside or a name in the training files.
  const isStaff = !/^(EXT|TRN)-/.test(person.code);
  const { counts } = person;

  const addNote = async () => {
    const text = await askPrompt({ title: "Add Note", label: "Note", placeholder: "Enter note…", confirmLabel: "Add" });
    if (!text?.trim()) return;
    try {
      await hrApi.addEmployeeNote(employeeId, text.trim());
      toastSuccess("Note added");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  };
  // Opening the checklist starts offboarding, so ask before the first time.
  const offboard = async () => {
    if (
      !person.offboardingStartedAt &&
      !(await confirm(`Start offboarding ${person.name}? Their status becomes "needs review" and they can no longer be dispatched.`, { confirmLabel: "Start offboarding" }))
    )
      return;
    setModal("offboard");
  };
  const emailResetLink = async () => {
    try {
      toastSuccess((await hrApi.resetEmployeePassword(employeeId)).data.message);
    } catch (err) {
      toastApiError(err);
    }
  };

  const printAction: DashboardMenuItem = { id: "print", label: "Print profile", onSelect: () => window.print() };
  const main: DashboardMenuItem = canManage ? { id: "edit", label: "Edit employee", onSelect: () => router.push(`/hr/employees/${employeeId}/edit`) } : printAction;
  const menu: DashboardMenuItem[] = [
    ...(canManage ? [{ id: "note", label: "Add note", onSelect: () => void addNote() }, printAction] : []),
    ...(canManage && person.canEmailResetLink ? [{ id: "reset", label: "Email password reset link", onSelect: () => void emailResetLink() }] : []),
    { id: "refresh", label: "Refresh", onSelect: reload },
    ...(canManage && isStaff && !person.terminatedAt
      ? [{ id: "offboard", label: person.offboardingStartedAt ? "Open offboarding" : "Start offboarding", destructive: true, onSelect: () => void offboard() }]
      : []),
  ];

  const at = neighbors.indexOf(employeeId);
  const goTo = (id?: string) => id && router.push(`/hr/employees/${id}${tab ? `?tab=${tab}` : ""}`);
  const notices = [
    person.offUntil ? `Off until ${formatYardDate(person.offUntil)} (approved time off)` : null,
    person.terminatedAt
      ? `Employment ended ${formatYardDate(person.terminatedAt)}`
      : person.offboardingStartedAt
        ? `Offboarding started ${formatYardDate(person.offboardingStartedAt)}${person.lastDay ? ` · last day ${formatYardDate(person.lastDay)}` : ""}`
        : null,
  ].filter(Boolean);

  return (
    <>
      <div className="space-y-4 bg-shell p-3 sm:p-5" data-print-root>
        {at >= 0 && neighbors.length > 1 ? (
          <nav aria-label="Employees in the list" className="flex items-center justify-end gap-2" data-print-hide>
            <DashboardToolbarButton disabled={at === 0} onClick={() => goTo(neighbors[at - 1])}>
              Previous
            </DashboardToolbarButton>
            <span className="px-1 font-sans text-[12px] uppercase text-[#71717B]">
              {at + 1} of {neighbors.length}
            </span>
            <DashboardToolbarButton disabled={at === neighbors.length - 1} onClick={() => goTo(neighbors[at + 1])}>
              Next
            </DashboardToolbarButton>
          </nav>
        ) : null}
        <RecordHeader
          title={`${person.name} · ${person.code}`}
          status={statusOf(person)}
          clientRecord={person.imported ? "Loaded from the client's records" : false}
          facts={keyFacts(person)}
          actions={
            <div className="flex flex-wrap items-center gap-2" data-print-hide>
              <DashboardToolbarButton variant={canManage ? "primary" : "glass"} onClick={main.onSelect}>
                {main.label}
              </DashboardToolbarButton>
              <MoreMenu items={menu} />
            </div>
          }
        />
        {notices.length ? (
          <DashboardPanel className="p-4">
            <EmptyLine>{notices.join(" · ")}</EmptyLine>
          </DashboardPanel>
        ) : null}

        <RecordTabs
          label={`Employee ${person.code}`}
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "overview", label: "Overview", render: () => <OverviewTab person={person} openTab={setTab} /> },
            { id: "work", label: "Work", count: counts.jobs, show: counts.jobs > 0, render: () => <WorkTab employeeId={employeeId} /> },
            { id: "tickets", label: "Tickets", count: counts.tickets, show: counts.tickets > 0, render: () => <TicketsTab employeeId={employeeId} /> },
            { id: "time", label: "Time", show: counts.time > 0, render: () => <TimeTab employeeId={employeeId} /> },
            { id: "forms", label: "Forms", count: counts.forms, show: counts.forms > 0, render: () => <FormsTab employeeId={employeeId} /> },
            { id: "training", label: "Training", count: counts.training, show: counts.training > 0, render: () => <TrainingTab person={person} /> },
            { id: "equipment", label: "Truck & equipment", show: counts.equipment > 0, render: () => <EquipmentTab person={person} /> },
            { id: "time-off", label: "Time off", count: counts.timeOff, show: counts.timeOff > 0, render: () => <TimeOffTab person={person} /> },
            // Outside trainees have neither pay nor a login here. The API refuses both to anyone but admins.
            { id: "pay", label: "Pay", show: isAdmin && !person.code.startsWith("EXT-"), render: () => <PayTab employeeId={employeeId} /> },
            {
              id: "access",
              label: "Access",
              show: isAdmin && !person.code.startsWith("EXT-"),
              render: () => (
                <RecordPanel title="Access · admins only" icon="clipboard">
                  <EmployeeAccess employeeId={employeeId} />
                </RecordPanel>
              ),
            },
            { id: "history", label: "History", show: counts.history > 0, render: () => <HistoryTab person={person} /> },
          ]}
        />
      </div>

      {confirmDialog}
      {dialogs}
      <OffboardingChecklistModal open={modal === "offboard"} employeeId={employeeId} onClose={closeModal} onProceed={() => setModal("terminate")} onSaved={reload} />
      <TerminationConfirmModal open={modal === "terminate"} employeeId={employeeId} onClose={closeModal} onBackToChecklist={() => setModal("offboard")} onTerminated={reload} />
    </>
  );
}
