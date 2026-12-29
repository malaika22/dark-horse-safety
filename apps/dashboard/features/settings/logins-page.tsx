"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardDataTable,
  DashboardPagination,
  DashboardSearchInput,
  DashboardTablePrimaryCell,
  DashboardToolbarButton,
  type DashboardDataTableColumn,
  DashboardSelect,
} from "@dark-horse-safety/ui";
import {
  FormDialog,
  INPUT,
  LABEL,
  NOTE,
  OneTimePasswordDialog,
  roleLabel,
  RoleSelect,
  ROLES,
  statusInWords,
} from "@/features/hr/employee-access";
import { validateSignInName } from "@/lib/auth-validation";
import { hrApi, type HrEmployee, type HrLoginRole, type HrTemporaryPassword } from "@/lib/hr-api";
import { settingsApi, type LoginMark, type LoginRow, type LoginsPage as Page } from "@/lib/settings-api";
import { toastApiError } from "@/lib/toast";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { AccessSectionLinks, SettingsPanel, settingsPageClass, useIsAdmin } from "./settings-frame";

export const LOGINS_PATH = "/settings/access-control/users";

export const MARKS: Record<LoginMark, { label: string; meaning: string }> = {
  WAITING: {
    label: "Sign-up waiting",
    meaning:
      "Someone made this login by themself. It lets nobody in until you approve it. If you do not know the person, refuse it.",
  },
  NO_EMPLOYEE: {
    label: "No employee",
    meaning:
      "It belongs to nobody on the employee list. That is right for office people who are not on it. If you do not know the person, turn it off.",
  },
  NEVER_SIGNED_IN: {
    label: "No sign-in recorded",
    meaning:
      "Nobody has signed in with it since sign-ins are recorded, which is new. People who were already signed in show here until they sign in again.",
  },
  INVITED_LONG_AGO: {
    label: "Old invite",
    meaning:
      "Invited more than 7 days ago and never used. The invite link no longer works. Reset the password to let the person in, or turn it off.",
  },
};

export function loginStatus(login: LoginRow) {
  if (login.refusedSignUp) return "Sign-up refused";
  if (login.status === "WAITING") return "Sign-up waiting for approval";
  return statusInWords({ ...login, status: login.status });
}

const STATES = [
  { value: "ACTIVE", label: "Active" },
  { value: "WAITING", label: "Sign-up waiting" },
  { value: "PENDING_PASSWORD", label: "Temporary password" },
  { value: "INVITED", label: "Invited" },
  { value: "LOCKED", label: "Locked" },
  { value: "DISABLED", label: "Turned off" },
];

const URL_DEFAULTS = { role: "", state: "", employee: "", page: "1", pageSize: "25" };

/** A search on the employee list. Nothing is filled in or suggested: a name that looks alike proves nothing. */
export function EmployeePicker({
  value,
  onChange,
}: {
  value: HrEmployee | null;
  onChange: (employee: HrEmployee | null) => void;
}) {
  const [text, setText] = React.useState("");
  const q = useDebouncedValue(text.trim());
  const [found, setFound] = React.useState<{ q: string; items: HrEmployee[] } | null>(null);

  React.useEffect(() => {
    if (q.length < 2) return;
    let cancelled = false;
    hrApi
      // Not the training-file records: they are often a second record of an employee.
      .listEmployees({ q, pageSize: 8, staffType: "STAFF" })
      .then(({ data }) => {
        if (!cancelled) setFound({ q, items: data.items });
      })
      .catch(toastApiError);
    return () => {
      cancelled = true;
    };
  }, [q]);

  if (value)
    return (
      <div>
        <span className={LABEL}>Employee</span>
        <div className="flex items-center justify-between gap-3 rounded-lg bg-[#18181B] px-3 py-2 font-sans text-[13px] text-[#E4E4E7]">
          <span className="min-w-0">
            {value.name}
            <span className="block text-[12px] text-[#A1A1AA]">
              {value.code} · {value.roleTitle}
            </span>
          </span>
          <DashboardToolbarButton type="button" onClick={() => onChange(null)}>
            Change
          </DashboardToolbarButton>
        </div>
      </div>
    );
  return (
    <div>
      <label className="block">
        <span className={LABEL}>Find the employee (name or number)</span>
        <input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" className={INPUT} />
      </label>
      {q.length >= 2 && found?.q === q ? (
        <ul className="mt-2 max-h-52 space-y-1 overflow-y-auto">
          {found.items.map((employee) => (
            <li key={employee.id}>
              <button
                type="button"
                onClick={() => onChange(employee)}
                className="w-full rounded-lg bg-[#18181B] px-3 py-2 text-left font-sans text-[13px] text-[#E4E4E7] hover:bg-[#27272A]"
              >
                {employee.name}
                <span className="block text-[12px] text-[#A1A1AA]">
                  {employee.code} · {employee.roleTitle}
                </span>
              </button>
            </li>
          ))}
          {found.items.length ? null : <li className={NOTE}>No employee found.</li>}
        </ul>
      ) : null}
    </div>
  );
}

function GiveDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [employee, setEmployee] = React.useState<HrEmployee | null>(null);
  return (
    <FormDialog
      title="Give an Employee Access"
      confirmLabel="Open Employee"
      onClose={onClose}
      onConfirm={async () => {
        if (!employee) throw new Error("Choose an employee");
        router.push(`/hr/employees/${employee.id}`);
      }}
    >
      <p className={NOTE}>
        The login of an employee is made on the employee&apos;s page, in the Access block. Technicians always go this way.
      </p>
      <EmployeePicker value={employee} onChange={setEmployee} />
    </FormDialog>
  );
}

function OfficeDialog({ onClose, onDone }: { onClose: () => void; onDone: (secret: HrTemporaryPassword) => void }) {
  const [firstName, setFirstName] = React.useState("");
  const [lastName, setLastName] = React.useState("");
  const [signInName, setSignInName] = React.useState("");
  const [role, setRole] = React.useState<HrLoginRole>("OPERATOR");
  return (
    <FormDialog
      title="New Login Without an Employee"
      confirmLabel="Create Login"
      onClose={onClose}
      onConfirm={async () => {
        if (!firstName.trim() || !lastName.trim()) throw new Error("Enter the first and the last name");
        const problem = validateSignInName(signInName);
        if (problem) throw new Error(problem);
        onDone(
          (await settingsApi.createOfficeLogin({ firstName, lastName, signInName: signInName.trim(), role })).data,
        );
      }}
    >
      <p className={NOTE}>
        Only for office people who are not on the employee list. For everyone else, and for every technician, make the
        login on the employee&apos;s page.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className={LABEL}>First name</span>
          <input value={firstName} maxLength={80} onChange={(e) => setFirstName(e.target.value)} autoComplete="off" className={INPUT} />
        </label>
        <label className="block">
          <span className={LABEL}>Last name</span>
          <input value={lastName} maxLength={80} onChange={(e) => setLastName(e.target.value)} autoComplete="off" className={INPUT} />
        </label>
      </div>
      <label className="block">
        <span className={LABEL}>Signs in with (email or mobile number)</span>
        <input value={signInName} onChange={(e) => setSignInName(e.target.value)} autoComplete="off" className={INPUT} />
      </label>
      <RoleSelect value={role} onChange={setRole} roles={ROLES.filter((r) => r.value !== "TECHNICIAN")} />
      <p className={NOTE}>You get a temporary password to hand over. No email is sent.</p>
    </FormDialog>
  );
}

const columns: DashboardDataTableColumn<LoginRow>[] = [
  {
    id: "name",
    header: "Name",
    width: "200px",
    cell: (row) => (
      <DashboardTablePrimaryCell
        title={`${row.name || "No name"}${row.self ? " (you)" : ""}`}
        subtitle={row.status === "WAITING" || row.refusedSignUp ? "Name as typed at sign-up" : undefined}
        className="max-w-none"
      />
    ),
  },
  {
    id: "marks",
    header: "To look at",
    width: "180px",
    wrap: true,
    cell: (row) => (
      <span className="flex flex-wrap gap-1">
        {row.marks.map((mark) => (
          <DashboardBadge key={mark} variant="warning" title={MARKS[mark].meaning}>
            {MARKS[mark].label}
          </DashboardBadge>
        ))}
      </span>
    ),
  },
  {
    id: "employee",
    header: "Employee",
    width: "180px",
    cell: (row) =>
      row.employee ? (
        <Link href={`/hr/employees/${row.employee.id}`} className="text-[#7DD3FC] hover:underline">
          {row.employee.name}
        </Link>
      ) : (
        "No employee"
      ),
  },
  { id: "signIn", header: "Signs in with", width: "220px", wrap: true, cell: (row) => <span className="break-all normal-case">{row.signInName ?? "—"}</span> },
  { id: "role", header: "Role", width: "110px", cell: (row) => roleLabel(row.role).split(" (")[0] },
  { id: "status", header: "Status", width: "220px", wrap: true, cell: loginStatus },
  { id: "last", header: "Last sign-in", width: "150px", cell: (row) => (row.lastSignInAt ? formatYardDateTime(row.lastSignInAt) : "None recorded") },
  { id: "made", header: "Made", width: "110px", cell: (row) => formatYardDate(row.createdAt) },
];

/** For the pages of the logins: the API refuses everyone else too. */
export function AdminsOnly({ children }: { children: React.ReactNode }) {
  if (useIsAdmin()) return children;
  return (
    <div className={settingsPageClass}>
      <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">Admins only</p>
    </div>
  );
}

export function LoginsPage() {
  return (
    <AdminsOnly>
      <Logins />
    </AdminsOnly>
  );
}

function Logins() {
  const router = useRouter();
  const [search, setSearch] = useUrlSearch();
  const q = useDebouncedValue(search.trim(), 250);
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const ready = useUrlReady();
  useRememberListUrl();
  const [data, setData] = React.useState<Page | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [dialog, setDialog] = React.useState<"give" | "office" | null>(null);
  const [secret, setSecret] = React.useState<HrTemporaryPassword | null>(null);

  React.useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    settingsApi.logins({ ...url, q }).then(
      (res) => {
        if (cancelled) return;
        setData(res.data);
        setFailed(false);
      },
      (error: unknown) => {
        if (cancelled) return;
        setFailed(true);
        toastApiError(error);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [ready, url, q, reloadKey]);

  const filter = (patch: Partial<typeof URL_DEFAULTS>) => setUrl({ ...patch, page: "1" });
  const summary = data?.summary;
  const marks = (Object.keys(MARKS) as LoginMark[]).filter((mark) => summary?.marks[mark]);

  return (
    <div className={settingsPageClass}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <AccessSectionLinks current="users" />
        <div className="flex flex-wrap gap-2">
          <DashboardToolbarButton onClick={() => setDialog("office")}>New Login Without an Employee</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" onClick={() => setDialog("give")}>Give an Employee Access</DashboardToolbarButton>
        </div>
      </div>

      {summary ? (
        <SettingsPanel className="space-y-3 p-4">
          <p className="font-sans text-[13px] text-[#E4E4E7]">
            {summary.total} {summary.total === 1 ? "login exists" : "logins exist"}. This is every login of the office and
            the phone app.{" "}
            {summary.needAttention
              ? `${summary.needAttention} to look at, listed first.`
              : "None needs a look."}{" "}
            Nobody you do not recognise should stay turned on.
          </p>
          {marks.length ? (
            <dl className="space-y-2">
              {marks.map((mark) => (
                <div key={mark} className="grid gap-1 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-3">
                  <dt className="font-sans text-[13px] text-[#FFB900]">
                    {MARKS[mark].label} · {summary.marks[mark]}
                  </dt>
                  <dd className={NOTE}>{MARKS[mark].meaning}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </SettingsPanel>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            if (url.page !== "1") filter({});
          }}
          placeholder="Search name, employee, email or phone"
          containerClassName="min-w-64 max-w-sm"
        />
        <DashboardSelect aria-label="Role" value={url.role} onChange={(e) => filter({ role: e.target.value })} className={INPUT} style={{ width: "auto", height: 32, paddingBlock: 0 }}>
          <option value="">Any role</option>
          {ROLES.map((role) => (
            <option key={role.value} value={role.value}>{role.label}</option>
          ))}
        </DashboardSelect>
        <DashboardSelect aria-label="Status" value={url.state} onChange={(e) => filter({ state: e.target.value })} className={INPUT} style={{ width: "auto", height: 32, paddingBlock: 0 }}>
          <option value="">Any status</option>
          {STATES.map((state) => (
            <option key={state.value} value={state.value}>{state.label}</option>
          ))}
        </DashboardSelect>
        <label className="flex items-center gap-2 font-sans text-[13px] text-[#E4E4E7]">
          <input type="checkbox" checked={url.employee === "none"} onChange={(e) => filter({ employee: e.target.checked ? "none" : "" })} />
          Only without an employee
        </label>
      </div>

      <SettingsPanel>
        <DashboardDataTable
          embedded
          packed
          columns={columns}
          rows={data?.items ?? []}
          getRowId={(row) => row.id}
          onRowClick={(row) => router.push(`${LOGINS_PATH}/${row.id}`)}
          rowHref={(row) => `${LOGINS_PATH}/${row.id}`}
          emptyMessage={
            failed ? (
              <span className="inline-flex items-center gap-3">
                Could not load the logins.
                <DashboardToolbarButton onClick={() => setReloadKey((k) => k + 1)}>Retry</DashboardToolbarButton>
              </span>
            ) : data ? (
              "No login matches."
            ) : (
              "Loading…"
            )
          }
        />
        <DashboardPagination
          className="px-4 py-3"
          page={data?.page ?? 1}
          pageSize={data?.pageSize ?? 25}
          total={data?.total ?? 0}
          onPageChange={(page) => setUrl({ page: String(page) })}
          onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
        />
      </SettingsPanel>

      {dialog === "give" ? <GiveDialog onClose={() => setDialog(null)} /> : null}
      {dialog === "office" ? (
        <OfficeDialog
          onClose={() => setDialog(null)}
          onDone={(next) => {
            setDialog(null);
            setSecret(next);
            setReloadKey((k) => k + 1);
          }}
        />
      ) : null}
      {secret ? <OneTimePasswordDialog secret={secret} onClose={() => setSecret(null)} /> : null}
    </div>
  );
}
