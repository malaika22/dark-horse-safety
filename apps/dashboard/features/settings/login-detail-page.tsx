"use client";

import * as React from "react";
import Link from "next/link";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardToolbarButton } from "@dark-horse-safety/ui";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import {
  FormDialog,
  INPUT,
  Item,
  LABEL,
  LoginPanel,
  NOTE,
  OneTimePasswordDialog,
  roleLabel,
  RoleSelect,
  TurnOffDialog,
} from "@/features/hr/employee-access";
import { validateSignInName } from "@/lib/auth-validation";
import { hrApi, type HrEmployee, type HrLoginRole, type HrTemporaryPassword } from "@/lib/hr-api";
import { settingsApi, type LoginDetail } from "@/lib/settings-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDateTime } from "@/lib/yard-time";
import { PanelBones, Skeleton } from "@/features/loading/skeletons";
import { AdminsOnly, EmployeePicker, LOGINS_PATH, loginStatus, MARKS } from "./logins-page";
import { SettingsPanel, settingsPageClass } from "./settings-frame";

const ACTIONS: Record<string, string> = {
  CREATE_LOGIN: "Login made",
  APPROVE_SIGN_UP: "Sign-up approved",
  REFUSE_SIGN_UP: "Sign-up refused",
  RESET_PASSWORD: "New temporary password",
  PREVIEW: "Dashboard previewed",
  DISABLE: "Turned off",
  ENABLE: "Turned on",
  CHANGE_ROLE: "Role changed",
  TIE_LOGIN: "Tied to an employee",
  UNTIE_LOGIN: "Untied from the employee",
};

function TieDialog({ onClose, onConfirm }: { onClose: () => void; onConfirm: (employeeId: string) => Promise<void> }) {
  const [employee, setEmployee] = React.useState<HrEmployee | null>(null);
  return (
    <FormDialog
      title="Tie to an Employee"
      confirmLabel="Tie"
      onClose={onClose}
      onConfirm={async () => {
        if (!employee) throw new Error("Choose an employee");
        await onConfirm(employee.id);
      }}
    >
      <p className={NOTE}>
        This login will then open that person&apos;s own jobs, hours and forms on the phone. Do it only when you know
        whose login it is. The same name is no proof.
      </p>
      <EmployeePicker value={employee} onChange={setEmployee} />
    </FormDialog>
  );
}

function ApproveDialog({
  signUpId,
  onClose,
  onDone,
}: {
  signUpId: string;
  onClose: () => void;
  onDone: (secret: HrTemporaryPassword) => void;
}) {
  const [employee, setEmployee] = React.useState<HrEmployee | null>(null);
  const [signInName, setSignInName] = React.useState("");
  const [role, setRole] = React.useState<HrLoginRole>("TECHNICIAN");
  return (
    <FormDialog
      title="Approve This Sign-Up"
      confirmLabel="Approve"
      onClose={onClose}
      onConfirm={async () => {
        if (!employee) throw new Error("Choose an employee");
        const problem = validateSignInName(signInName);
        if (problem) throw new Error(problem);
        onDone(
          (await hrApi.approveEmployeeSignUp(employee.id, { signUpId, signInName: signInName.trim(), role })).data,
        );
      }}
    >
      <p className={NOTE}>
        Anyone can sign up under any name, so the name proves nothing. Ask the person which email or mobile number they
        used.
      </p>
      <EmployeePicker value={employee} onChange={setEmployee} />
      <label className="block">
        <span className={LABEL}>Their email or mobile number, in full</span>
        <input value={signInName} onChange={(e) => setSignInName(e.target.value)} autoComplete="off" className={INPUT} />
      </label>
      <RoleSelect value={role} onChange={setRole} />
      <p className={NOTE}>The password they chose stops working. You get a temporary one to hand over.</p>
    </FormDialog>
  );
}

/** For a technician who is not on the employee list yet: what they typed at sign-up is filled in, except how they sign in. */
function NewTechnicianDialog({ login, onClose, onDone }: { login: LoginDetail; onClose: () => void; onDone: (secret: HrTemporaryPassword, phoneNotSaved: string | null) => void }) {
  const [firstName, setFirstName] = React.useState(login.firstName ?? "");
  const [lastName, setLastName] = React.useState(login.lastName ?? "");
  const [roleTitle, setRoleTitle] = React.useState("Field Technician");
  const [signInName, setSignInName] = React.useState("");
  const field = (label: string, value: string, onChange: (value: string) => void) => (
    <label className="block">
      <span className={LABEL}>{label}</span>
      <input value={value} maxLength={80} onChange={(e) => onChange(e.target.value)} autoComplete="off" className={INPUT} />
    </label>
  );
  return (
    <FormDialog
      title="Approve as a New Technician"
      confirmLabel="Create Technician"
      onClose={onClose}
      onConfirm={async () => {
        if (!firstName.trim() || !lastName.trim()) throw new Error("Enter the first and the last name");
        if (!roleTitle.trim()) throw new Error("Enter the role");
        const problem = validateSignInName(signInName);
        if (problem) throw new Error(problem);
        const { data } = await settingsApi.approveNewSignUp(login.id, { firstName, lastName, roleTitle, signInName: signInName.trim() });
        onDone(data, data.phoneNotSaved);
      }}
    >
      <p className={NOTE}>
        This adds them to the employee list. If they are on it already, cancel and choose &quot;Approve for an Employee&quot;.
        Anyone can sign up under any name, so ask the person which email or mobile number they used.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {field("First name", firstName, setFirstName)}
        {field("Last name", lastName, setLastName)}
      </div>
      {field("Role", roleTitle, setRoleTitle)}
      <label className="block">
        <span className={LABEL}>Their email or mobile number, in full</span>
        <input value={signInName} onChange={(e) => setSignInName(e.target.value)} autoComplete="off" className={INPUT} />
      </label>
      <p className={NOTE}>The password they chose stops working. You get a temporary one to hand over.</p>
    </FormDialog>
  );
}

export function LoginDetailPage({ id }: { id: string }) {
  return (
    <AdminsOnly>
      <LoginView id={id} />
    </AdminsOnly>
  );
}

function LoginView({ id }: { id: string }) {
  const { askConfirm, dialogs } = useCrmDialogs();
  const [login, setLogin] = React.useState<LoginDetail | null>(null);
  const [problem, setProblem] = React.useState<"missing" | "failed" | null>(null);
  const [dialog, setDialog] = React.useState<"tie" | "approve" | "new" | "refuse" | null>(null);
  const [secret, setSecret] = React.useState<HrTemporaryPassword | null>(null);

  const load = React.useCallback(
    () =>
      settingsApi.login(id).then(
        ({ data }) => {
          setLogin(data);
          setProblem(null);
        },
        (error: unknown) => setProblem(error instanceof ApiError && error.status === 404 ? "missing" : "failed"),
      ),
    [id],
  );
  React.useEffect(() => {
    void load();
  }, [load]);

  /** Shows the changed login; rejects when it failed, so a dialog stays open. */
  const save = async (work: Promise<{ data: LoginDetail }>, message: string) => {
    setLogin((await work).data);
    setDialog(null);
    toastSuccess(message);
  };

  const untie = async () => {
    const ok = await askConfirm({
      title: "Untie From the Employee",
      description:
        "The phone stops showing this person's jobs and hours at once. The login itself stays on: turn it off too if it should not get in at all.",
      confirmLabel: "Untie",
      destructive: true,
    });
    if (ok) await save(settingsApi.untieLogin(id), "Untied").catch(toastApiError);
  };

  if (!login && !problem)
    return (
      <Skeleton what="the login" look="page">
        <PanelBones icon={false} lines={5} />
        <PanelBones icon={false} lines={2} />
        <PanelBones icon={false} />
      </Skeleton>
    );
  if (!login)
    return (
      <div className={settingsPageClass}>
        <p className={NOTE}>
          {problem === "missing" ? "There is no such login." : "Could not load the login."}
        </p>
        {problem === "failed" ? <DashboardToolbarButton onClick={() => void load()}>Retry</DashboardToolbarButton> : null}
        <Link href={LOGINS_PATH} className="page-link font-sans text-[13px]">All logins</Link>
      </div>
    );

  const { status, employee } = login;
  return (
    <div className={settingsPageClass}>
      <SettingsPanel className="space-y-4 p-4">
        <h2 className="font-sans text-[16px] font-[590] text-[#E4E4E7]">{login.name || "No name"}</h2>
        {login.marks.length ? (
          <ul className="space-y-1">
            {login.marks.map((mark) => (
              <li key={mark} className={NOTE}>
                <span className="text-[#FFB900]">{MARKS[mark].label}.</span> {MARKS[mark].meaning}
              </li>
            ))}
          </ul>
        ) : null}
        {login.refusal ? <p className={NOTE}>{login.refusal}</p> : null}
        {status === "WAITING" ? (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <Item label="Status" value={loginStatus(login)} />
              <Item label="Signed up with" value={login.signInName ?? "—"} />
              {login.email && login.phone ? <Item label="Mobile number typed" value={login.phone} /> : null}
              <Item label="Signed up" value={formatYardDateTime(login.createdAt)} />
            </div>
            <div className="flex flex-wrap gap-2">
              <DashboardToolbarButton variant="primary" onClick={() => setDialog("new")}>Approve as a New Technician</DashboardToolbarButton>
              <DashboardToolbarButton onClick={() => setDialog("approve")}>Approve for an Employee</DashboardToolbarButton>
              <DashboardToolbarButton onClick={() => setDialog("refuse")}>Refuse</DashboardToolbarButton>
            </div>
          </>
        ) : (
          <>
            {login.refusedSignUp ? (
              <p className={NOTE}>This was a sign-up, and it was refused. Turned on, it only waits for approval again.</p>
            ) : null}
            <LoginPanel
              login={{ ...login, status }}
              hasEmployee={!!employee}
              enableNote={login.refusedSignUp ? "It goes back to the waiting sign-ups. It lets nobody in until you approve it." : undefined}
              reload={load}
              actions={{
                reset: () => settingsApi.resetLogin(id),
                disable: (reason) => settingsApi.disableLogin(id, reason),
                enable: (phoneApp) => settingsApi.enableLogin(id, phoneApp),
                changeRole: (role) => settingsApi.changeLoginRole(id, role),
              }}
            />
            <Item label="Made" value={formatYardDateTime(login.createdAt)} />
          </>
        )}
      </SettingsPanel>

      {status === "WAITING" || login.refusedSignUp ? null : (
        <SettingsPanel className="space-y-3 p-4">
          <h3 className={LABEL}>Employee</h3>
          {employee ? (
            <>
              <p className="font-sans text-[13px]">
                <Link href={`/hr/employees/${employee.id}`} className="page-link">{employee.name}</Link>{" "}
                <span className="text-[#A1A1AA]">{employee.code}</span>
              </p>
              <DashboardToolbarButton onClick={() => void untie()}>Untie, Wrong Person</DashboardToolbarButton>
            </>
          ) : (
            <>
              <p className={NOTE}>Not tied to an employee.</p>
              <DashboardToolbarButton onClick={() => setDialog("tie")}>Tie to an Employee</DashboardToolbarButton>
            </>
          )}
        </SettingsPanel>
      )}

      <SettingsPanel className="space-y-3 p-4">
        <h3 className={LABEL}>History</h3>
        {login.history.length ? (
          <ul className="space-y-2">
            {login.history.map((event) => (
              <li key={event.id} className="font-sans text-[13px] text-[#E4E4E7]">
                {ACTIONS[event.action] ?? event.action}
                {event.action === "CHANGE_ROLE" && event.oldRole && event.newRole
                  ? `: ${roleLabel(event.oldRole as HrLoginRole)} to ${roleLabel(event.newRole as HrLoginRole)}`
                  : ""}
                <span className="block text-[12px] text-[#A1A1AA]">
                  {formatYardDateTime(event.createdAt)} · {event.userName}
                  {event.reason ? ` · ${event.reason}` : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className={NOTE}>Nothing recorded. Logins made before this history began have none.</p>
        )}
      </SettingsPanel>

      {dialog === "tie" ? (
        <TieDialog onClose={() => setDialog(null)} onConfirm={(employeeId) => save(settingsApi.tieLogin(id, employeeId), "Tied to the employee")} />
      ) : null}
      {dialog === "approve" ? (
        <ApproveDialog
          signUpId={id}
          onClose={() => setDialog(null)}
          onDone={(next) => {
            setDialog(null);
            setSecret(next);
            void load();
          }}
        />
      ) : null}
      {dialog === "new" ? (
        <NewTechnicianDialog
          login={login}
          onClose={() => setDialog(null)}
          onDone={(next, phoneNotSaved) => {
            setDialog(null);
            setSecret(next);
            if (phoneNotSaved) toastApiError(new Error(`The mobile number ${phoneNotSaved} could not be saved. Write it down.`));
            void load();
          }}
        />
      ) : null}
      {dialog === "refuse" ? (
        <TurnOffDialog
          title="Refuse This Sign-Up"
          confirmLabel="Refuse"
          note="The login is turned off and can never be used unless you approve it later. Nothing is deleted."
          onClose={() => setDialog(null)}
          onConfirm={(reason) => save(settingsApi.refuseSignUp(id, reason), "Sign-up refused")}
        />
      ) : null}
      {secret ? <OneTimePasswordDialog secret={secret} onClose={() => setSecret(null)} /> : null}
      {dialogs}
    </div>
  );
}
