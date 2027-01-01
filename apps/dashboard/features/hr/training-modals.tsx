"use client";

import * as React from "react";
import {
  DashboardSelect,
  DashboardModal,
  DashboardToolbarButton,
  cn,
  DashboardInput,
} from "@dark-horse-safety/ui";
import { hrApi, type HrEmployee } from "@/lib/hr-api";
import { crmApi } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";

/** Every employee for a picker, page by page (the API returns at most 200 a page). */
export async function listAllEmployees() {
  const all: HrEmployee[] = [];
  for (let page = 1; ; page += 1) {
    const res = await hrApi.listEmployees({ page, pageSize: 200 });
    all.push(...res.data.items);
    if (res.data.items.length < 200 || all.length >= res.data.total) return all;
  }
}

/** Stores a certificate file with the app's uploads (R2, or the API disk) and returns where it is. */
export async function uploadCertificate(file: File) {
  const contentBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"));
    reader.readAsDataURL(file);
  });
  const res = await crmApi.uploadFile({
    folder: "training/certificates",
    fileName: file.name,
    mimeType: file.type || undefined,
    contentBase64,
  });
  return {
    url: res.data.url,
    name: file.name,
    size: `${Math.max(1, Math.round(file.size / 1024))} KB`,
  };
}

/** Uploads go in as JSON (base64), which the API caps at 12 MB: keep the file well under it. */
export const MAX_CERTIFICATE_BYTES = 8 * 1024 * 1024;

export type CertificateFile = { name: string; size: string; url: string };

/** The file picked beside an employee's certification, as a certificate of its own with the dates typed there. */
export function saveCertificateFile(
  employeeId: string,
  file: CertificateFile,
  cert: { certificationHeld?: string | null; certExpiryDate?: string | null; certIssuingBody?: string | null },
) {
  return hrApi.createTrainingCertificate({
    employeeId,
    label: cert.certificationHeld || file.name,
    expiryAt: cert.certExpiryDate || undefined,
    issuingBody: cert.certIssuingBody || undefined,
    fileName: file.name,
    fileSize: file.size,
    fileUrl: file.url,
  });
}

/** One certificate file, stored as soon as it is picked; the page saves it with `createTrainingCertificate`. */
export function CertificateFileField({
  file,
  onChange,
}: {
  file: CertificateFile | null;
  onChange: (file: CertificateFile | null) => void;
}) {
  const [uploading, setUploading] = React.useState(false);
  return (
    <div>
      <FieldLabel>Certificate Upload</FieldLabel>
      <div className="flex h-10 items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3">
        <span className="truncate font-sans text-[12px] uppercase text-[#A1A1AA]">
          {uploading ? "Uploading…" : (file?.name ?? "No file selected")}
        </span>
        <label className="cursor-pointer font-sans text-[12px] font-normal uppercase text-[#60A5FA] hover:underline">
          Upload
          <input
            type="file"
            accept=".pdf,image/*"
            className="hidden"
            disabled={uploading}
            onChange={(e) => {
              const picked = e.target.files?.[0];
              e.target.value = "";
              if (!picked) return;
              if (picked.size > MAX_CERTIFICATE_BYTES) {
                toastApiError(new Error("The file is over 8 MB"));
                return;
              }
              setUploading(true);
              uploadCertificate(picked).then(onChange).catch(toastApiError).finally(() => setUploading(false));
            }}
          />
        </label>
      </div>
    </div>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">
      {children}
    </span>
  );
}

function TextInput({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <label className="block min-w-0">
      <FieldLabel>{label}</FieldLabel>
      <DashboardInput
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#A1A1AA]"
      />
    </label>
  );
}

function SelectInput({
  label,
  value,
  onChange,
  placeholder,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <label className="block min-w-0">
      <FieldLabel>{label}</FieldLabel>
      <DashboardSelect
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase outline-none",
          value ? "text-[#E4E4E7]" : "text-[#A1A1AA]",
        )}
      >
        <option value="">{placeholder || "Select"}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </DashboardSelect>
    </label>
  );
}

function ChipToggle({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={cn(
              "rounded-full border-[0.5px] px-3 py-1.5 font-sans text-[12px] font-normal uppercase tracking-[-0.01em] transition-colors",
              active
                ? "border-[#E4E4E7] bg-[#E4E4E7] text-[#0B0B0C]"
                : "border-[#27272A] bg-transparent text-[#A1A1AA]",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function ToggleSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors",
        checked ? "bg-[#34C759]" : "bg-[#27272A]",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform",
          checked ? "left-[22px]" : "left-0.5",
        )}
      />
    </button>
  );
}

const ASSIGN_EMPTY = {
  courseId: "",
  courseName: "",
  employeeIds: [] as string[],
  dueDate: "",
  reason: "",
  notify: true,
  linkedSource: "",
};

export function AssignTrainingModal({
  open,
  onClose,
  onSaved,
  defaultReason,
  defaultLinkedSource,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  defaultReason?: string;
  defaultLinkedSource?: string;
}) {
  const [form, setForm] = React.useState(ASSIGN_EMPTY);
  const [courses, setCourses] = React.useState<
    Array<{ id: string; name: string }>
  >([]);
  const [employees, setEmployees] = React.useState<HrEmployee[]>([]);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setForm({
      ...ASSIGN_EMPTY,
      reason: defaultReason || "",
      linkedSource: defaultLinkedSource || "",
      notify: true,
    });
    setPickerOpen(false);
    void (async () => {
      try {
        const [c, e] = await Promise.all([
          hrApi.listTrainingCourses(),
          listAllEmployees(),
        ]);
        setCourses(c.data.map((x) => ({ id: x.id, name: x.name })));
        setEmployees(e);
      } catch (err) {
        toastApiError(err);
      }
    })();
  }, [open, defaultReason, defaultLinkedSource]);

  const selectedEmployees = employees.filter((e) =>
    form.employeeIds.includes(e.id),
  );

  async function submit() {
    if (!form.courseId && !form.courseName.trim()) {
      toastApiError(new Error("Select a course"));
      return;
    }
    if (form.employeeIds.length === 0) {
      toastApiError(new Error("Add at least one technician"));
      return;
    }
    if (!form.reason) {
      toastApiError(new Error("Choose a reason"));
      return;
    }
    setBusy(true);
    try {
      await hrApi.assignTraining({
        courseId: form.courseId || undefined,
        courseName: form.courseName.trim() || undefined,
        employeeIds: form.employeeIds,
        dueDate: form.dueDate || undefined,
        reason: form.reason,
        notify: form.notify,
        linkedSource: form.linkedSource.trim() || undefined,
      });
      toastSuccess("Training assigned");
      onSaved();
      onClose();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Assign Training"
      widthClassName="max-w-lg"
      footer={
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="font-sans text-[12px] uppercase text-[#A1A1AA]"
          >
            Cancel
          </button>
          <PayrollPrimaryButton onClick={submit} disabled={busy}>
            Assign Training
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-4">
        <SelectInput
          label="Course"
          value={form.courseId}
          onChange={(v) => {
            const c = courses.find((x) => x.id === v);
            setForm((f) => ({
              ...f,
              courseId: v,
              courseName: c?.name || "",
            }));
          }}
          placeholder="Select a course"
          options={courses.map((c) => ({ value: c.id, label: c.name }))}
        />

        <div>
          <FieldLabel>Assign To</FieldLabel>
          <div className="flex flex-wrap items-center gap-2">
            {selectedEmployees.map((e) => (
              <button
                key={e.id}
                type="button"
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    employeeIds: f.employeeIds.filter((id) => id !== e.id),
                  }))
                }
                className="rounded-full bg-[#E4E4E7] px-3 py-1.5 font-sans text-[12px] font-normal uppercase text-[#0B0B0C]"
              >
                {e.name} ×
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPickerOpen((v) => !v)}
              className={cn(
                "rounded-full border-[0.5px] border-dashed px-3 py-1.5 font-sans text-[12px] font-normal uppercase",
                selectedEmployees.length === 0
                  ? "border-transparent bg-[#E4E4E7] text-[#0B0B0C]"
                  : "border-[#27272A] text-[#A1A1AA]",
              )}
            >
              + Add Technician
            </button>
          </div>
          {pickerOpen ? (
            <div className="mt-2 max-h-40 overflow-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#141414]">
              {employees.map((e) => {
                const on = form.employeeIds.includes(e.id);
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        employeeIds: on
                          ? f.employeeIds.filter((id) => id !== e.id)
                          : [...f.employeeIds, e.id],
                      }))
                    }
                    className={cn(
                      "flex w-full items-center justify-between px-3 py-2 text-left font-sans text-[12px] uppercase",
                      on ? "bg-[#18181B] text-[#E4E4E7]" : "text-[#C8C8C8]",
                    )}
                  >
                    <span>{e.name}</span>
                    <span className="text-[#A1A1AA]">{e.code}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <TextInput
          label="Due Date"
          type="date"
          value={form.dueDate}
          onChange={(v) => setForm((f) => ({ ...f, dueDate: v }))}
        />

        <div>
          <FieldLabel>Reason</FieldLabel>
          <ChipToggle
            value={form.reason}
            onChange={(v) => setForm((f) => ({ ...f, reason: v }))}
            options={[
              { value: "NEW_HIRE", label: "New Hire" },
              { value: "RENEWAL", label: "Renewal" },
              { value: "BBS_RETRAIN", label: "BBS Retrain" },
              { value: "SSE", label: "SSE" },
            ]}
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <FieldLabel>Notify Technician</FieldLabel>
          <ToggleSwitch
            checked={form.notify}
            onChange={(v) => setForm((f) => ({ ...f, notify: v }))}
          />
        </div>

        <TextInput
          label="Linked Source Record"
          value={form.linkedSource}
          onChange={(v) => setForm((f) => ({ ...f, linkedSource: v }))}
          placeholder="No linked record"
        />
      </div>
    </DashboardModal>
  );
}

const CERT_EMPTY = {
  employeeId: "",
  label: "",
  expiryAt: "",
  verification: "",
  issuingBody: "",
  fileName: "",
  fileSize: "",
  fileUrl: "",
  renewalReminder: true,
};

export function CertificateRecordModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = React.useState(CERT_EMPTY);
  const [employees, setEmployees] = React.useState<HrEmployee[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) return;
    setForm(CERT_EMPTY);
    void (async () => {
      try {
        setEmployees(await listAllEmployees());
      } catch (err) {
        toastApiError(err);
      }
    })();
  }, [open]);

  async function submit() {
    if (!form.employeeId) {
      toastApiError(new Error("Select who the certificate is for"));
      return;
    }
    if (!form.label.trim()) {
      toastApiError(new Error("Certificate label is required"));
      return;
    }
    setBusy(true);
    try {
      await hrApi.createTrainingCertificate({
        employeeId: form.employeeId,
        label: form.label.trim(),
        expiryAt: form.expiryAt || undefined,
        verification: form.verification || undefined,
        issuingBody: form.issuingBody.trim() || undefined,
        fileName: form.fileName || undefined,
        fileSize: form.fileSize || undefined,
        fileUrl: form.fileUrl || undefined,
        renewalReminder: form.renewalReminder,
      });
      toastSuccess("Certificate saved");
      onSaved();
      onClose();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Certificate Record"
      widthClassName="max-w-lg"
      footer={
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="font-sans text-[12px] uppercase text-[#A1A1AA]"
          >
            Cancel
          </button>
          <PayrollPrimaryButton onClick={submit} disabled={busy || uploading}>
            Save Certificate
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-4">
        <SelectInput
          label="Certificate For"
          value={form.employeeId}
          onChange={(v) => setForm((f) => ({ ...f, employeeId: v }))}
          placeholder="Select employee"
          options={employees.map((e) => ({
            value: e.id,
            label: e.name,
          }))}
        />

        <TextInput
          label="Certificate"
          value={form.label}
          onChange={(v) => setForm((f) => ({ ...f, label: v }))}
          placeholder="What the certificate is for"
        />

        <TextInput
          label="Expiry Date"
          type="date"
          value={form.expiryAt}
          onChange={(v) => setForm((f) => ({ ...f, expiryAt: v }))}
        />

        <div>
          <FieldLabel>Verification Status</FieldLabel>
          <ChipToggle
            value={form.verification}
            onChange={(v) => setForm((f) => ({ ...f, verification: v }))}
            options={[
              { value: "VERIFIED", label: "Verified" },
              { value: "PENDING", label: "Pending" },
              { value: "REJECTED", label: "Rejected" },
            ]}
          />
        </div>

        <TextInput
          label="Issuing Body"
          value={form.issuingBody}
          onChange={(v) => setForm((f) => ({ ...f, issuingBody: v }))}
          placeholder="E.g. NIOSH, Red Cross, OSHA"
        />

        <div>
          <FieldLabel>Certificate Upload</FieldLabel>
          {form.fileName ? (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
                  {form.fileName}
                </p>
                <p className="font-sans text-[12px] text-[#A1A1AA]">
                  {form.fileSize || "—"}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setForm((f) => ({ ...f, fileName: "", fileSize: "", fileUrl: "" }))
                }
                className="text-[#A1A1AA]"
                aria-label="Remove file"
              >
                ×
              </button>
            </div>
          ) : null}
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.size > MAX_CERTIFICATE_BYTES) {
                toastApiError(new Error("The file is over 8 MB"));
                return;
              }
              setUploading(true);
              uploadCertificate(file)
                .then((saved) =>
                  setForm((f) => ({
                    ...f,
                    fileName: saved.name,
                    fileSize: saved.size,
                    fileUrl: saved.url,
                    label: f.label || saved.name,
                  })),
                )
                .catch(toastApiError)
                .finally(() => setUploading(false));
            }}
          />
          <DashboardToolbarButton
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? "Uploading…" : "+ Upload Certificate"}
          </DashboardToolbarButton>
        </div>

        <div className="flex items-center justify-between gap-4">
          <FieldLabel>Renewal Reminder</FieldLabel>
          <ToggleSwitch
            checked={form.renewalReminder}
            onChange={(v) => setForm((f) => ({ ...f, renewalReminder: v }))}
          />
        </div>
      </div>
    </DashboardModal>
  );
}
