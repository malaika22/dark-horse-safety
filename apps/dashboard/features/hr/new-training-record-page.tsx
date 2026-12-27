"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardPanelTitle,
  DashboardSelectField,
  DashboardTextAreaField,
  DashboardTextField,
  DashboardToolbarButton,
} from "@dark-horse-safety/ui";
import { hrApi, type HrEmployee } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";
import {
  MAX_CERTIFICATE_BYTES,
  listAllEmployees,
  uploadCertificate,
} from "@/features/hr/training-modals";
import { yardTodayYmd } from "@/lib/yard-time";

const EMPTY = {
  employeeId: "",
  courseId: "",
  issuingBody: "",
  instructor: "",
  completedAt: "",
  expiryAt: "",
  score: "",
  cost: "",
  certificateName: "",
  certificateSize: "",
  certificateUrl: "",
  reminderLead: "",
  notes: "",
};

export function NewTrainingRecordPage() {
  const router = useRouter();
  const [form, setForm] = React.useState(EMPTY);
  const [employees, setEmployees] = React.useState<HrEmployee[]>([]);
  const [courses, setCourses] = React.useState<
    Array<{ id: string; name: string }>
  >([]);
  const [busy, setBusy] = React.useState(false);
  const [loadingOptions, setLoadingOptions] = React.useState(true);
  const [uploading, setUploading] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  useSetHeaderBreadcrumb("Employees & HR / Training / New Training Record");
  useSetHeaderActions(null, []);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [e, c] = await Promise.all([
          listAllEmployees(),
          hrApi.listTrainingCourses(),
        ]);
        if (cancelled) return;
        setEmployees(e);
        setCourses(c.data.map((x) => ({ id: x.id, name: x.name })));
      } catch (err) {
        toastApiError(err);
      } finally {
        if (!cancelled) setLoadingOptions(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function submit() {
    if (!form.employeeId) {
      toastApiError(new Error("Employee is required"));
      return;
    }
    if (!form.courseId) {
      toastApiError(new Error("Course is required"));
      return;
    }
    if (!form.completedAt) {
      toastApiError(new Error("Completion date is required"));
      return;
    }
    if (form.completedAt > yardTodayYmd()) {
      toastApiError(new Error("The completion date is in the future"));
      return;
    }
    if (form.expiryAt && form.expiryAt <= form.completedAt) {
      toastApiError(new Error("The expiry date must be after the completion date"));
      return;
    }
    setBusy(true);
    try {
      await hrApi.createTrainingRecord({
        employeeId: form.employeeId,
        courseId: form.courseId,
        issuingBody: form.issuingBody.trim() || undefined,
        instructor: form.instructor.trim() || undefined,
        completedAt: form.completedAt || undefined,
        expiryAt: form.expiryAt || undefined,
        score: form.score.trim() || undefined,
        cost: form.cost.trim() || undefined,
        certificateName: form.certificateName || undefined,
        certificateSize: form.certificateSize || undefined,
        certificateUrl: form.certificateUrl || undefined,
        reminderLead: form.reminderLead.trim() || undefined,
        notes: form.notes.trim() || undefined,
      });
      toastSuccess("Training record added");
      router.push("/hr/training");
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-panel">
        <div className="border-b-[0.5px] border-[#18181B] px-4 py-3">
          <DashboardPanelTitle icon="lightning" title="Training Details" />
        </div>
        <div className="grid gap-4 p-4 sm:grid-cols-2">
          <DashboardSelectField
            label="Employee"
            value={form.employeeId}
            onChange={(e) =>
              setForm((f) => ({ ...f, employeeId: e.target.value }))
            }
            placeholder="Select employee"
            loading={loadingOptions}
            options={employees.map((e) => ({
              value: e.id,
              label: e.name,
            }))}
          />
          <DashboardSelectField
            label="Course (from Course Library)"
            value={form.courseId}
            onChange={(e) =>
              setForm((f) => ({ ...f, courseId: e.target.value }))
            }
            placeholder="Select a course"
            loading={loadingOptions}
            options={courses.map((c) => ({
              value: c.id,
              label: c.name,
            }))}
          />
          <DashboardTextField
            label="Issuing Body"
            value={form.issuingBody}
            onChange={(e) =>
              setForm((f) => ({ ...f, issuingBody: e.target.value }))
            }
            placeholder="Optional"
          />
          <DashboardTextField
            label="Instructor"
            value={form.instructor}
            onChange={(e) =>
              setForm((f) => ({ ...f, instructor: e.target.value }))
            }
            placeholder="Optional"
          />
          <DashboardTextField
            label="Completion Date"
            type="date"
            value={form.completedAt}
            onChange={(e) =>
              setForm((f) => ({ ...f, completedAt: e.target.value }))
            }
            placeholder="YYYY-MM-DD"
          />
          <DashboardTextField
            label="Expiry Date"
            type="date"
            value={form.expiryAt}
            onChange={(e) =>
              setForm((f) => ({ ...f, expiryAt: e.target.value }))
            }
            placeholder="YYYY-MM-DD"
          />
          <DashboardTextField
            label="Score"
            value={form.score}
            onChange={(e) =>
              setForm((f) => ({ ...f, score: e.target.value }))
            }
            placeholder="Optional"
          />
          <DashboardTextField
            label="Cost"
            value={form.cost}
            onChange={(e) =>
              setForm((f) => ({ ...f, cost: e.target.value }))
            }
            placeholder="Optional"
          />
        </div>
      </section>

      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-panel">
        <div className="border-b-[0.5px] border-[#18181B] px-4 py-3">
          <DashboardPanelTitle
            icon="lightning"
            title="Certificate & Reminders"
          />
        </div>
        <div className="space-y-4 p-4">
          <div>
            <span className="mb-2 block font-sans text-[12px] font-normal uppercase leading-none text-[#71717B] md:text-[13px]">
              Certificate Upload
            </span>
            {form.certificateName ? (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5">
                <p className="min-w-0 truncate font-sans text-[13px] uppercase text-[#E4E4E7]">
                  {form.certificateName}
                  {form.certificateSize ? (
                    <span className="ml-2 text-[#71717B]">
                      {form.certificateSize}
                    </span>
                  ) : null}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    setForm((f) => ({
                      ...f,
                      certificateName: "",
                      certificateSize: "",
                      certificateUrl: "",
                    }))
                  }
                  className="shrink-0 font-sans text-[14px] text-[#71717B] hover:text-[#E4E4E7]"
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
                      certificateName: saved.name,
                      certificateSize: saved.size,
                      certificateUrl: saved.url,
                    })),
                  )
                  .catch(toastApiError)
                  .finally(() => setUploading(false));
              }}
            />
            <DashboardToolbarButton onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? "Uploading…" : "+ Upload Certificate"}
            </DashboardToolbarButton>
          </div>

          <DashboardTextField
            label="Renewal Reminder Lead Time"
            value={form.reminderLead}
            onChange={(e) =>
              setForm((f) => ({ ...f, reminderLead: e.target.value }))
            }
            placeholder="Optional"
          />

          <DashboardTextAreaField
            label="Notes"
            value={form.notes}
            onChange={(e) =>
              setForm((f) => ({ ...f, notes: e.target.value }))
            }
            rows={4}
            placeholder="Optional"
          />
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <DashboardToolbarButton onClick={() => router.push("/hr/training")}>
          Cancel
        </DashboardToolbarButton>
        <PayrollPrimaryButton disabled={busy || uploading} onClick={() => void submit()}>
          Add Record
        </PayrollPrimaryButton>
      </div>
    </div>
  );
}
