"use client";

import * as React from "react";
import Link from "next/link";
import { ApiError } from "@dark-horse-safety/api-client";
import { cn } from "@dark-horse-safety/ui";
import { safetyApi, type SafetyFormPreview } from "@/lib/safety-api";
import { formatYardDate } from "@/lib/yard-time";
import { useUrlSearch } from "@/lib/use-url-search";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { OpsDetailStateGate } from "@/features/operations/operations-states";

function MetaCell({ label, value, href }: { label: string; value: string; href?: string }) {
  return (
    <div className="min-w-0">
      <p className="font-sans text-[12px] uppercase tracking-[0.04em] text-[#71717B]">
        {label}
      </p>
      {href ? (
        <Link href={href} className="mt-1 block break-words font-sans text-[13px] font-medium uppercase text-[#E4E4E7] hover:text-[#3B82F6]">
          {value}
        </Link>
      ) : (
        <p className="mt-1 whitespace-pre-line break-words font-sans text-[13px] font-medium uppercase text-[#E4E4E7]">
          {value}
        </p>
      )}
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="break-inside-avoid rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
      <p className="mb-3 font-sans text-[12px] font-medium uppercase text-[#71717B]">{title}</p>
      {children}
    </div>
  );
}

export function SafetyFormPrintPreviewPage({ formId }: { formId: string }) {
  const [submissionId] = useUrlSearch("submissionId");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notFound, setNotFound] = React.useState(false);
  const [reveal, setReveal] = React.useState(false);
  const [preview, setPreview] = React.useState<SafetyFormPreview | null>(null);

  useSetHeaderBreadcrumb(
    preview?.printTitle
      ? `Safety & Comp. / Forms / ${preview.printTitle}`
      : "Safety & Comp. / Forms / Print Preview",
  );

  useSetHeaderActions(null, [formId]);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const res = await safetyApi.previewForm(formId, submissionId || undefined, reveal);
      setPreview(res.data);
    } catch (err) {
      setNotFound(err instanceof ApiError && err.status === 404);
      setError(err instanceof Error ? err.message : "Failed to load preview");
    } finally {
      setLoading(false);
    }
  }, [formId, submissionId, reveal]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const sub = preview?.submission;
  const answers = preview?.answers;
  const locked = sub?.status === "LOCKED";
  const submitted = formatYardDate(sub?.submittedAt);
  const empty =
    answers &&
    !answers.fields.length &&
    !answers.sections.length &&
    !answers.tables.length &&
    !answers.signoffs.length &&
    !answers.photos.length;

  return (
    <OpsDetailStateGate
      loading={loading}
      error={error}
      onRetry={() => void load()}
      errorTitle={notFound ? "Submission doesn't exist" : undefined}
      backHref={notFound ? `/safety/forms/${formId}` : undefined}
    >
      {preview && sub && answers ? (
        <div className="mx-auto max-w-3xl bg-shell p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="flex min-w-0 items-center gap-2">
              <Link
                href={`/safety/forms/${formId}`}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#71717B] hover:bg-[#18181B] hover:text-[#E4E4E7]"
                aria-label="Close"
              >
                ✕
              </Link>
              <p className="min-w-0 break-words font-sans text-[13px] font-medium uppercase text-[#E4E4E7]">
                {preview.printTitle}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {preview.canReveal ? (
                <button
                  type="button"
                  onClick={() => setReveal((v) => !v)}
                  className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#18181B]"
                >
                  {reveal ? "Hide Phones" : "Reveal Phones"}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => window.print()}
                className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#18181B]"
              >
                Print
              </button>
            </div>
          </div>

          <div className="space-y-4 rounded-lg border-[0.5px] border-[#27272A] bg-[#09090B] p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b-[0.5px] border-[#27272A] pb-4">
              <div className="min-w-0">
                <p className="break-words font-sans text-[14px] font-semibold uppercase text-[#E4E4E7]">
                  {preview.form.title}
                </p>
                <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                  {sub.formType}
                  {sub.formVersion ? ` · GoCanvas version ${sub.formVersion}` : ""}
                </p>
              </div>
              <div className="text-right">
                <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">
                  {sub.submissionNumber ?? sub.code}
                </p>
                <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                  {preview.previewDate}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <MetaCell
                label="Work Order"
                value={sub.workOrderCode ?? "—"}
                href={sub.workOrderId ? `/operations/work-orders/${sub.workOrderId}` : undefined}
              />
              <MetaCell label="Customer" value={sub.customerName ?? "—"} />
              <MetaCell label="Location" value={sub.locationLabel ?? "Not recorded"} />
              <MetaCell label="Submitted" value={submitted} />
              <MetaCell label="Submitted By" value={sub.submittedByName ?? "Not recorded"} />
              <MetaCell label="Client Status" value={sub.clientStatus ?? "Not recorded"} />
              <MetaCell label="GPS" value={answers.gps ?? "Not recorded"} />
            </div>

            {preview.masked ? (
              <p className="font-sans text-[12px] uppercase text-[#71717B] print:hidden">
                Phone numbers show their last 4
                {preview.canReveal ? " · Reveal Phones shows them" : " · only admins can reveal them"}
              </p>
            ) : null}

            {empty ? (
              <p className="font-sans text-[13px] uppercase text-[#71717B]">
                No answers were captured for this submission.
              </p>
            ) : null}

            {answers.fields.length ? (
              <Block title="Answers">
                <div className="grid gap-4 sm:grid-cols-2">
                  {answers.fields.map((f, i) => (
                    <MetaCell key={`${f.label}-${i}`} label={f.label} value={f.value} />
                  ))}
                </div>
              </Block>
            ) : null}

            {answers.sections.map((section) => (
              <Block key={section.title} title={section.title}>
                <ul className="space-y-2">
                  {section.items.map((item, i) => (
                    <li key={`${item.title}-${i}`} className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="break-words font-sans text-[13px] uppercase text-[#E4E4E7]">{item.title}</p>
                        {item.note ? (
                          <p className="break-words font-sans text-[12px] uppercase text-[#71717B]">{item.note}</p>
                        ) : null}
                      </div>
                      <span className="shrink-0 font-sans text-[12px] uppercase text-[#A1A1AA]">{item.status}</span>
                    </li>
                  ))}
                </ul>
              </Block>
            ))}

            {answers.tables.map((table) => (
              <Block key={table.title} title={table.title}>
                <div className="overflow-x-auto">
                  <table className="w-full font-sans text-[12px] uppercase">
                    <thead>
                      <tr>
                        {table.columns.map((c) => (
                          <th key={c} className="px-2 py-1 text-left font-medium text-[#71717B]">{c}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {table.rows.map((row, r) => (
                        <tr key={r} className="border-t-[0.5px] border-[#27272A]">
                          {row.map((cell, c) => (
                            <td key={c} className="px-2 py-1 align-top text-[#E4E4E7]">{cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Block>
            ))}

            {answers.signoffs.length ? (
              <Block title="Sign-offs">
                <ul className="space-y-2">
                  {answers.signoffs.map((p, i) => (
                    <li key={`${p.name}-${i}`} className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="break-words font-sans text-[13px] uppercase text-[#E4E4E7]">{p.name}</p>
                        <p className="break-words font-sans text-[12px] uppercase text-[#71717B]">
                          {[p.role, p.meta].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      <span className="shrink-0 font-sans text-[12px] uppercase text-[#A1A1AA]">{p.status}</span>
                    </li>
                  ))}
                </ul>
              </Block>
            ) : null}

            {answers.photos.length ? (
              <Block title={`Signatures & Photos · ${answers.photos.length}`}>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {answers.photos.map((photo) => (
                    <figure key={photo.url} className="min-w-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={photo.url} alt={photo.columnName} loading="lazy" className="h-28 w-full rounded-md bg-[#E4E4E7] object-contain" />
                      <figcaption className="mt-1 break-words font-sans text-[11px] uppercase text-[#71717B]">
                        {photo.columnName}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </Block>
            ) : null}

            <div className="flex flex-wrap items-end justify-between gap-4 border-t-[0.5px] border-[#27272A] pt-4">
              <div className="space-y-1 font-sans text-[12px] uppercase text-[#71717B]">
                <p>Submission ID: {sub.submissionNumber ?? sub.code}</p>
                <p>Submitted By: {sub.submittedByName ?? "Not recorded"}</p>
                <p>Submitted At: {submitted}</p>
              </div>
              <span
                className={cn(
                  "rounded-full border-[0.5px] px-4 py-2 font-sans text-[12px] uppercase",
                  locked
                    ? "border-[#3B82F6] text-[#3B82F6]"
                    : "border-[#27272A] text-[#71717B]",
                )}
              >
                {locked ? "Locked Submission" : sub.status}
              </span>
            </div>
          </div>
        </div>
      ) : null}
    </OpsDetailStateGate>
  );
}
