"use client";

import * as React from "react";
import {
  DashboardToolbarButton,
  Dialog,
  DialogContent,
  DialogTitle,
  DashboardSelect,
} from "@dark-horse-safety/ui";
import {
  hrApi,
  type HrEmployeeAccess,
  type HrLoginRole,
  type HrTemporaryPassword,
} from "@/lib/hr-api";
import { validateSignInName } from "@/lib/auth-validation";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDateTime } from "@/lib/yard-time";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { LinesSkeleton } from "@/features/loading/skeletons";

export type Login = Exclude<HrEmployeeAccess, { status: "NONE" }>;

export const ROLES: { value: HrLoginRole; label: string }[] = [
  { value: "TECHNICIAN", label: "Technician (phone app only)" },
  { value: "OPERATOR", label: "Operator" },
  { value: "SUPERVISOR", label: "Supervisor" },
  { value: "ADMIN", label: "Admin" },
];
export const roleLabel = (role: HrLoginRole) =>
  ROLES.find((r) => r.value === role)?.label ?? role;

export const LABEL =
  "mb-1.5 block font-sans text-[12px] uppercase tracking-[-0.01em] text-[#A1A1AA]";
export const NOTE = "font-sans text-[13px] leading-relaxed text-[#A1A1AA]";
export const INPUT =
  "h-10 w-full rounded-lg border-[0.5px] border-[#3F3F46] bg-[#18181B] px-3 font-sans text-[13px] text-[#E4E4E7] outline-none focus:border-[#71717B]";

const isPast = (iso: string | null) => !iso || Date.parse(iso) <= Date.now();

export function statusInWords(
  login: Pick<Login, "status" | "temporaryPasswordUntil" | "lockedUntil">,
) {
  switch (login.status) {
    case "PENDING_PASSWORD":
      return isPast(login.temporaryPasswordUntil)
        ? "Temporary password has expired. Reset it to give a new one."
        : `Temporary password not changed yet. It works until ${formatYardDateTime(login.temporaryPasswordUntil)}.`;
    case "LOCKED":
      return isPast(login.lockedUntil)
        ? "Active"
        : `Locked after wrong passwords until ${formatYardDateTime(login.lockedUntil)}`;
    case "DISABLED":
      return "Turned off";
    case "INVITED":
      return "Invited, never used. Reset the password to let them in.";
    default:
      return "Active";
  }
}

export function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <span className={LABEL}>{label}</span>
      <p className="break-words font-sans text-[13px] text-[#E4E4E7]">{value}</p>
    </div>
  );
}

export function RoleSelect({
  value,
  onChange,
  roles = ROLES,
}: {
  value: HrLoginRole;
  onChange: (role: HrLoginRole) => void;
  roles?: typeof ROLES;
}) {
  return (
    <label className="block">
      <span className={LABEL}>Role</span>
      <DashboardSelect
        value={value}
        onChange={(e) => onChange(e.target.value as HrLoginRole)}
        className={INPUT}
      >
        {roles.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </DashboardSelect>
    </label>
  );
}

export function FormDialog({
  title,
  confirmLabel,
  onClose,
  onConfirm,
  children,
}: {
  title: string;
  confirmLabel: string;
  onClose: () => void;
  /** Rejects when it failed; the dialog then stays open. */
  onConfirm: () => Promise<void>;
  children: React.ReactNode;
}) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="w-[min(92vw,460px)] bg-[#0D0D0D] p-5">
        <DialogTitle className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
          {title}
        </DialogTitle>
        <form
          className="mt-4 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void (async () => {
              setBusy(true);
              try {
                await onConfirm();
              } catch (err) {
                toastApiError(err);
              } finally {
                setBusy(false);
              }
            })();
          }}
        >
          {children}
          <div className="flex justify-end gap-2">
            <DashboardToolbarButton type="button" onClick={onClose} disabled={busy}>
              Cancel
            </DashboardToolbarButton>
            <DashboardToolbarButton type="submit" variant="primary" disabled={busy}>
              {confirmLabel}
            </DashboardToolbarButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GiveDialog({
  employeeId,
  suggestion,
  onClose,
  onDone,
}: {
  employeeId: string;
  suggestion: { email: string; listedAs: string | null; shared: boolean } | null;
  onClose: () => void;
  onDone: (secret: HrTemporaryPassword) => void;
}) {
  const [signInName, setSignInName] = React.useState(suggestion?.email ?? "");
  const [role, setRole] = React.useState<HrLoginRole>("TECHNICIAN");
  return (
    <FormDialog
      title="Give App Access"
      confirmLabel="Create Login"
      onClose={onClose}
      onConfirm={async () => {
        const problem = validateSignInName(signInName);
        if (problem) throw new Error(problem);
        onDone(
          (await hrApi.giveEmployeeAccess(employeeId, { signInName: signInName.trim(), role }))
            .data,
        );
      }}
    >
      <label className="block">
        <span className={LABEL}>Signs in with (email or mobile number)</span>
        <input
          value={signInName}
          onChange={(e) => setSignInName(e.target.value)}
          autoComplete="off"
          className={INPUT}
        />
      </label>
      {suggestion ? (
        <p className={NOTE}>
          {suggestion.listedAs
            ? `Suggested from the client's login list, where it belongs to "${suggestion.listedAs}".`
            : "Suggested from the email on this employee's record."}{" "}
          {suggestion.shared
            ? "More than one person on that list uses it, so ask for a personal one. "
            : ""}
          Check that it is right: whoever reads this mailbox can reset the password.
        </p>
      ) : null}
      <RoleSelect value={role} onChange={setRole} />
      <p className={NOTE}>
        You get a temporary password to hand over. No email is sent.
      </p>
    </FormDialog>
  );
}

function ApproveDialog({
  employeeId,
  signUps,
  onClose,
  onDone,
}: {
  employeeId: string;
  signUps: Extract<HrEmployeeAccess, { status: "NONE" }>["signUps"];
  onClose: () => void;
  onDone: (secret: HrTemporaryPassword) => void;
}) {
  const [signUpId, setSignUpId] = React.useState("");
  const [signInName, setSignInName] = React.useState("");
  const [role, setRole] = React.useState<HrLoginRole>("TECHNICIAN");
  return (
    <FormDialog
      title="Approve a Sign-Up"
      confirmLabel="Approve"
      onClose={onClose}
      onConfirm={async () => {
        if (!signUpId) throw new Error("Choose a sign-up");
        const problem = validateSignInName(signInName);
        if (problem) throw new Error(problem);
        onDone(
          (
            await hrApi.approveEmployeeSignUp(employeeId, {
              signUpId,
              signInName: signInName.trim(),
              role,
            })
          ).data,
        );
      }}
    >
      <p className={NOTE}>
        Anyone can sign up under any name, so the name below proves nothing. Ask
        the person which email or mobile number they used.
      </p>
      <fieldset className="max-h-52 space-y-1 overflow-y-auto">
        <legend className={LABEL}>Waiting sign-ups</legend>
        {signUps.map((s) => (
          <label
            key={s.id}
            className="flex cursor-pointer items-start gap-3 rounded-lg bg-[#18181B] px-3 py-2"
          >
            <input
              type="radio"
              name="sign-up"
              checked={signUpId === s.id}
              onChange={() => setSignUpId(s.id)}
              className="mt-1"
            />
            <span className="min-w-0 font-sans text-[13px] text-[#E4E4E7]">
              {s.signInName}
              <span className="block text-[12px] text-[#A1A1AA]">
                {s.typedName ? `Typed the name "${s.typedName}"` : "Typed no name"} ·{" "}
                {formatYardDateTime(s.signedUpAt)}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="block">
        <span className={LABEL}>Their email or mobile number, in full</span>
        <input
          value={signInName}
          onChange={(e) => setSignInName(e.target.value)}
          autoComplete="off"
          className={INPUT}
        />
      </label>
      <RoleSelect value={role} onChange={setRole} />
      <p className={NOTE}>
        The password they chose stops working. You get a temporary one to hand
        over.
      </p>
    </FormDialog>
  );
}

function EnableDialog({
  login,
  hasEmployee,
  note = "They can sign in again with their password.",
  onClose,
  onConfirm,
}: {
  login: Login;
  hasEmployee: boolean;
  note?: string;
  onClose: () => void;
  onConfirm: (phoneApp: boolean) => Promise<void>;
}) {
  const [phoneApp, setPhoneApp] = React.useState(hasEmployee && login.role === "TECHNICIAN");
  return (
    <FormDialog
      title="Turn Login On"
      confirmLabel="Turn On"
      onClose={onClose}
      onConfirm={() => onConfirm(phoneApp)}
    >
      <p className={NOTE}>{note}</p>
      {login.phoneApp || !hasEmployee ? null : (
        <label className="flex items-center gap-3 font-sans text-[13px] text-[#E4E4E7]">
          <input
            type="checkbox"
            checked={phoneApp}
            onChange={(e) => setPhoneApp(e.target.checked)}
          />
          Allow the phone app again too
        </label>
      )}
    </FormDialog>
  );
}

export function TurnOffDialog({
  title = "Turn Login Off",
  confirmLabel = "Turn Off",
  note = "The person is signed out at once, on the web and on the phone.",
  onClose,
  onConfirm,
}: {
  title?: string;
  confirmLabel?: string;
  note?: string;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = React.useState("");
  return (
    <FormDialog
      title={title}
      confirmLabel={confirmLabel}
      onClose={onClose}
      onConfirm={() => onConfirm(reason)}
    >
      <p className={NOTE}>{note}</p>
      <label className="block">
        <span className={LABEL}>Why (kept in the history, optional)</span>
        <input
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
          className={INPUT}
        />
      </label>
    </FormDialog>
  );
}

/** Closes only with its button: the password cannot be shown again. */
export function OneTimePasswordDialog({
  secret,
  onClose,
}: {
  secret: HrTemporaryPassword;
  onClose: () => void;
}) {
  const [copied, setCopied] = React.useState(false);
  return (
    <Dialog open>
      <DialogContent className="w-[min(92vw,460px)] bg-[#0D0D0D] p-5" data-print-hide>
        <DialogTitle className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
          Temporary Password
        </DialogTitle>
        <div className="mt-4 space-y-4">
          <p className="font-sans text-[13px] font-[590] text-[#CAC897]">
            Copy it now. You won&apos;t see this again.
          </p>
          <Item label="Signs in with" value={secret.signInName} />
          <div>
            <span className={LABEL}>Temporary password</span>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 select-all break-all rounded-lg bg-[#18181B] px-3 py-2.5 font-mono text-[15px] text-[#E4E4E7]">
                {secret.temporaryPassword}
              </code>
              <DashboardToolbarButton
                onClick={() => {
                  navigator.clipboard.writeText(secret.temporaryPassword).then(
                    () => setCopied(true),
                    () =>
                      toastApiError(
                        new Error("Could not copy. Select the password and copy it by hand."),
                      ),
                  );
                }}
              >
                {copied ? "Copied" : "Copy"}
              </DashboardToolbarButton>
            </div>
          </div>
          <p className={NOTE}>
            Works until {formatYardDateTime(secret.temporaryPasswordUntil)}. Give
            it to the person yourself. They sign in once on this web page and
            choose their own password. Technicians do this too: the phone app
            cannot do it and lets them in only afterwards.
          </p>
          <div className="flex justify-end">
            <DashboardToolbarButton variant="primary" onClick={onClose}>
              Done
            </DashboardToolbarButton>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export type LoginActions = {
  reset: () => Promise<{ data: HrTemporaryPassword }>;
  disable: (reason: string) => Promise<unknown>;
  enable: (phoneApp: boolean) => Promise<unknown>;
  changeRole: (role: HrLoginRole) => Promise<unknown>;
};

/** One login and the buttons that apply to it, on the employee page and in Settings → Users. */
export function LoginPanel({
  login,
  hasEmployee,
  enableNote,
  actions,
  reload,
}: {
  login: Login;
  hasEmployee: boolean;
  enableNote?: string;
  actions: LoginActions;
  reload: () => Promise<void>;
}) {
  const { askConfirm, askPick, dialogs } = useCrmDialogs();
  const [dialog, setDialog] = React.useState<"enable" | "disable" | null>(null);
  const [secret, setSecret] = React.useState<HrTemporaryPassword | null>(null);
  const [busy, setBusy] = React.useState(false);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
      void reload();
    }
  };

  const reset = async () => {
    const ok = await askConfirm({
      title: "Reset Password",
      description:
        "The person is signed out everywhere and gets a new temporary password from you. No email is sent.",
      confirmLabel: "Reset",
    });
    if (ok) await run(async () => setSecret((await actions.reset()).data));
  };

  const changeRole = async () => {
    const role = await askPick({
      title: "Change Role",
      label: "New role, counts at once",
      options: ROLES.filter(
        (r) => r.value !== login.role && (hasEmployee || r.value !== "TECHNICIAN"),
      ),
      confirmLabel: "Change",
    });
    if (role)
      await run(async () => {
        await actions.changeRole(role as HrLoginRole);
        toastSuccess("Role changed");
      });
  };

  /** For the dialogs, which stay open when it fails. */
  const finish = async (work: Promise<unknown>, message: string) => {
    await work;
    setDialog(null);
    toastSuccess(message);
    void reload();
  };

  return (
    <div className="space-y-4">
      <Item label="Status" value={statusInWords(login)} />
      <div className="grid gap-3 sm:grid-cols-4">
        <Item label="Signs in with" value={login.signInName ?? "—"} />
        <Item label="Role" value={roleLabel(login.role)} />
        <Item
          label="Last sign-in"
          value={login.lastSignInAt ? formatYardDateTime(login.lastSignInAt) : "None recorded yet"}
        />
        {hasEmployee ? (
          <Item label="Phone app" value={login.phoneApp ? "Allowed" : "Not allowed"} />
        ) : null}
      </div>
      {login.self ? (
        <p className={NOTE}>This is your own login. Another admin has to change it.</p>
      ) : (
        <div className="flex flex-wrap gap-2" data-print-hide>
          {login.refusal ? null : login.status === "DISABLED" ? (
            <DashboardToolbarButton disabled={busy} onClick={() => setDialog("enable")}>
              Turn On
            </DashboardToolbarButton>
          ) : (
            <DashboardToolbarButton disabled={busy} onClick={() => void reset()}>
              Reset Temporary Password
            </DashboardToolbarButton>
          )}
          {login.refusal ? null : (
            <DashboardToolbarButton disabled={busy} onClick={() => void changeRole()}>
              Change Role
            </DashboardToolbarButton>
          )}
          {login.status === "DISABLED" ? null : (
            <DashboardToolbarButton disabled={busy} onClick={() => setDialog("disable")}>
              Turn Off
            </DashboardToolbarButton>
          )}
        </div>
      )}

      {dialog === "enable" ? (
        <EnableDialog
          login={login}
          hasEmployee={hasEmployee}
          note={enableNote}
          onClose={() => setDialog(null)}
          onConfirm={(phoneApp) => finish(actions.enable(phoneApp), "Login turned on")}
        />
      ) : null}
      {dialog === "disable" ? (
        <TurnOffDialog
          onClose={() => setDialog(null)}
          onConfirm={(reason) => finish(actions.disable(reason), "Login turned off")}
        />
      ) : null}
      {secret ? (
        <OneTimePasswordDialog secret={secret} onClose={() => setSecret(null)} />
      ) : null}
      {dialogs}
    </div>
  );
}

/** The login of one employee: what it is, and the buttons that apply. Render for admins only. */
export function EmployeeAccess({ employeeId }: { employeeId: string }) {
  const [access, setAccess] = React.useState<HrEmployeeAccess | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [dialog, setDialog] = React.useState<"give" | "approve" | null>(null);
  const [secret, setSecret] = React.useState<HrTemporaryPassword | null>(null);

  const load = React.useCallback(
    () =>
      hrApi.employeeAccess(employeeId).then(
        ({ data }) => {
          setAccess(data);
          setFailed(false);
        },
        () => setFailed(true),
      ),
    [employeeId],
  );

  React.useEffect(() => {
    void load();
  }, [load]);

  const showSecret = (next: HrTemporaryPassword) => {
    setDialog(null);
    setSecret(next);
    void load();
  };

  if (!access && !failed) return <LinesSkeleton what="the login" />;
  if (!access)
    return (
      <div className="flex items-center gap-3 py-3">
        <p className={NOTE}>Could not load the login.</p>
        <DashboardToolbarButton onClick={() => void load()}>Retry</DashboardToolbarButton>
      </div>
    );

  return (
    <div className="space-y-4">
      {access.status === "NONE" ? (
        <>
          <Item label="Status" value={access.refusal ?? "No app access"} />
          {access.refusal ? null : (
            <div className="flex flex-wrap gap-2" data-print-hide>
              <DashboardToolbarButton variant="primary" onClick={() => setDialog("give")}>
                Give App Access
              </DashboardToolbarButton>
              {access.signUps.length ? (
                <DashboardToolbarButton onClick={() => setDialog("approve")}>
                  Approve a Sign-Up ({access.signUps.length} waiting)
                </DashboardToolbarButton>
              ) : null}
            </div>
          )}
        </>
      ) : (
        <LoginPanel
          login={access}
          hasEmployee
          reload={load}
          actions={{
            reset: () => hrApi.resetEmployeeAccess(employeeId),
            disable: (reason) => hrApi.disableEmployeeAccess(employeeId, reason),
            enable: (phoneApp) => hrApi.enableEmployeeAccess(employeeId, { phoneApp }),
            changeRole: (role) => hrApi.changeEmployeeRole(employeeId, role),
          }}
        />
      )}

      {dialog === "give" && access.status === "NONE" ? (
        <GiveDialog
          employeeId={employeeId}
          suggestion={access.suggestion}
          onClose={() => setDialog(null)}
          onDone={showSecret}
        />
      ) : null}
      {dialog === "approve" && access.status === "NONE" ? (
        <ApproveDialog
          employeeId={employeeId}
          signUps={access.signUps}
          onClose={() => setDialog(null)}
          onDone={showSecret}
        />
      ) : null}
      {secret ? (
        <OneTimePasswordDialog secret={secret} onClose={() => setSecret(null)} />
      ) : null}
    </div>
  );
}
