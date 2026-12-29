"use client";

import * as React from "react";
import {
  DashboardToolbarButton,
  Dialog,
  DialogContent,
  DialogTitle,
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

type Login = Exclude<HrEmployeeAccess, { status: "NONE" }>;
type OpenDialog = "give" | "approve" | "enable" | null;

const ROLES: { value: HrLoginRole; label: string }[] = [
  { value: "TECHNICIAN", label: "Technician (phone app only)" },
  { value: "OPERATOR", label: "Operator" },
  { value: "SUPERVISOR", label: "Supervisor" },
  { value: "ADMIN", label: "Admin" },
];
const roleLabel = (role: HrLoginRole) =>
  ROLES.find((r) => r.value === role)?.label ?? role;

const LABEL =
  "mb-1.5 block font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]";
const NOTE = "font-sans text-[13px] leading-relaxed text-[#A1A1AA]";
const INPUT =
  "h-10 w-full rounded-lg border-[0.5px] border-[#3F3F46] bg-[#18181B] px-3 font-sans text-[13px] text-[#E4E4E7] outline-none focus:border-[#71717B]";

const isPast = (iso: string | null) => !iso || Date.parse(iso) <= Date.now();

function statusInWords(login: Login) {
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
      return "Waiting. Reset the password to let them in.";
    default:
      return "Active";
  }
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <span className={LABEL}>{label}</span>
      <p className="break-words font-sans text-[13px] text-[#E4E4E7]">{value}</p>
    </div>
  );
}

function RoleSelect({
  value,
  onChange,
}: {
  value: HrLoginRole;
  onChange: (role: HrLoginRole) => void;
}) {
  return (
    <label className="block">
      <span className={LABEL}>Role</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as HrLoginRole)}
        className={INPUT}
      >
        {ROLES.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function FormDialog({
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
  onClose,
  onConfirm,
}: {
  login: Login;
  onClose: () => void;
  onConfirm: (phoneApp: boolean) => Promise<void>;
}) {
  const [phoneApp, setPhoneApp] = React.useState(login.role === "TECHNICIAN");
  return (
    <FormDialog
      title="Turn Login On"
      confirmLabel="Turn On"
      onClose={onClose}
      onConfirm={() => onConfirm(phoneApp)}
    >
      <p className={NOTE}>They can sign in again with their password.</p>
      {login.phoneApp ? null : (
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

/** Closes only with its button: the password cannot be shown again. */
function OneTimePasswordDialog({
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

/** The login of one employee: what it is, and the buttons that apply. Render for admins only. */
export function EmployeeAccess({ employeeId }: { employeeId: string }) {
  const { askConfirm, askPick, dialogs } = useCrmDialogs();
  const [access, setAccess] = React.useState<HrEmployeeAccess | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [dialog, setDialog] = React.useState<OpenDialog>(null);
  const [secret, setSecret] = React.useState<HrTemporaryPassword | null>(null);
  const [busy, setBusy] = React.useState(false);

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

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toastApiError(err);
      void load();
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    const ok = await askConfirm({
      title: "Reset Password",
      description:
        "The person is signed out everywhere and gets a new temporary password from you. No email is sent.",
      confirmLabel: "Reset",
    });
    if (ok)
      await run(async () => showSecret((await hrApi.resetEmployeeAccess(employeeId)).data));
  };

  const disable = async () => {
    const ok = await askConfirm({
      title: "Turn Login Off",
      description: "The person is signed out at once, on the web and on the phone.",
      confirmLabel: "Turn Off",
      destructive: true,
    });
    if (ok)
      await run(async () => {
        setAccess((await hrApi.disableEmployeeAccess(employeeId)).data);
        toastSuccess("Login turned off");
      });
  };

  const changeRole = async (current: HrLoginRole) => {
    const role = await askPick({
      title: "Change Role",
      label: "New role, counts at once",
      options: ROLES.filter((r) => r.value !== current),
      confirmLabel: "Change",
    });
    if (role)
      await run(async () => {
        setAccess((await hrApi.changeEmployeeRole(employeeId, role as HrLoginRole)).data);
        toastSuccess("Role changed");
      });
  };

  if (!access)
    return (
      <div className="flex items-center gap-3 py-3">
        <p className={NOTE}>{failed ? "Could not load the login." : "Loading…"}</p>
        {failed ? (
          <DashboardToolbarButton onClick={() => void load()}>Retry</DashboardToolbarButton>
        ) : null}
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
        <>
          <Item label="Status" value={statusInWords(access)} />
          <div className="grid gap-3 sm:grid-cols-4">
            <Item label="Signs in with" value={access.signInName ?? "—"} />
            <Item label="Role" value={roleLabel(access.role)} />
            <Item
              label="Last sign-in"
              value={
                access.lastSignInAt ? formatYardDateTime(access.lastSignInAt) : "None recorded yet"
              }
            />
            <Item label="Phone app" value={access.phoneApp ? "Allowed" : "Not allowed"} />
          </div>
          {access.self ? (
            <p className={NOTE}>
              This is your own login. Another admin has to change it.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2" data-print-hide>
              {access.refusal ? null : access.status === "DISABLED" ? (
                <DashboardToolbarButton disabled={busy} onClick={() => setDialog("enable")}>
                  Turn On
                </DashboardToolbarButton>
              ) : (
                <DashboardToolbarButton disabled={busy} onClick={() => void reset()}>
                  Reset Temporary Password
                </DashboardToolbarButton>
              )}
              {access.refusal ? null : (
                <DashboardToolbarButton
                  disabled={busy}
                  onClick={() => void changeRole(access.role)}
                >
                  Change Role
                </DashboardToolbarButton>
              )}
              {access.status === "DISABLED" ? null : (
                <DashboardToolbarButton disabled={busy} onClick={() => void disable()}>
                  Turn Off
                </DashboardToolbarButton>
              )}
            </div>
          )}
        </>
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
      {dialog === "enable" && access.status !== "NONE" ? (
        <EnableDialog
          login={access}
          onClose={() => setDialog(null)}
          onConfirm={async (phoneApp) => {
            setAccess((await hrApi.enableEmployeeAccess(employeeId, { phoneApp })).data);
            setDialog(null);
            toastSuccess("Login turned on");
          }}
        />
      ) : null}
      {secret ? (
        <OneTimePasswordDialog secret={secret} onClose={() => setSecret(null)} />
      ) : null}
      {dialogs}
    </div>
  );
}
