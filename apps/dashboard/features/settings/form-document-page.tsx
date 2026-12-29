"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardToolbarButton } from "@dark-horse-safety/ui";
import { settingsApi, type FormDocument } from "@/lib/settings-api";
import { toastApiError } from "@/lib/toast";
import { useSetHeaderBreadcrumb, useSetHeaderPageTitle } from "@/features/app-shell/header-actions-context";

export function FormDocumentPage({ id }: { id: string }) {
  const router = useRouter();
  const [doc, setDoc] = React.useState<FormDocument | null>(null);
  const [reveal, setReveal] = React.useState(false);
  useSetHeaderBreadcrumb(doc ? `Settings / Form Builder / ${doc.title}` : "Settings / Form Builder");
  useSetHeaderPageTitle(doc?.title ?? "Form");

  React.useEffect(() => {
    settingsApi.formDocument(id, reveal).then((res) => setDoc(res.data)).catch((error) => toastApiError(error));
  }, [id, reveal]);

  if (!doc) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading form...</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-hidden bg-[#09090B] p-5">
      <div className="mb-4 flex items-center justify-between gap-2">
        <button type="button" onClick={() => router.back()} className="rounded-md bg-[#18181B] px-3 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">
          ← Back
        </button>
        {doc.canReveal ? (
          <DashboardToolbarButton onClick={() => setReveal((r) => !r)}>{reveal ? "Hide Phones" : "Reveal Phones"}</DashboardToolbarButton>
        ) : null}
      </div>
      <article className="rounded-lg border-[0.5px] border-[#18181B] bg-[#141416] p-5 sm:p-8">
        <div className="mb-4 flex items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded bg-[#8B1E1E] font-sans text-[12px] font-[590] text-white">DH</span>
          <p className="font-sans text-[12px] uppercase tracking-[0.08em] text-[#E4E4E7]">Dark Horse Display</p>
        </div>
        <h1 className="font-sans text-[20px] font-[590] uppercase text-[#E4E4E7]">{doc.title}</h1>
        <p className="mt-1 font-sans text-[13px] text-[#71717B]">{doc.kicker}</p>
        <div className="mt-6 space-y-6">
          {doc.sections.map((section, index) => (
            <SectionView key={`${section.kind}-${index}`} section={section} />
          ))}
        </div>
      </article>
    </div>
  );
}

function SectionView({ section }: { section: FormDocument["sections"][number] }) {
  if (section.kind === "fields") {
    const columns = section.columns === 2 ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3";
    return (
      <section className="border-t-[0.5px] border-[#18181B] pt-4">
        {section.title ? <p className="mb-4 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{section.title}</p> : null}
        <div className={`grid gap-x-8 gap-y-4 ${columns}`}>
          {section.fields.map((field, fieldIndex) => (
            <div key={`${field.label}-${fieldIndex}`}>
              <p className="font-sans text-[12px] uppercase tracking-[0.04em] text-[#71717B]">{field.label}</p>
              <p className="mt-1 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{field.value}</p>
            </div>
          ))}
        </div>
      </section>
    );
  }
  if (section.kind === "table") {
    return (
      <section className="border-t-[0.5px] border-[#18181B] pt-4">
        {section.title ? <p className="mb-3 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{section.title}</p> : null}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left">
            <thead>
              <tr>
                {section.columns.map((column, columnIndex) => (
                  <th key={`${column}-${columnIndex}`} className="border-b-[0.5px] border-[#18181B] px-2 py-2 font-sans text-[12px] font-normal uppercase text-[#71717B]">{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {section.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} className="border-b-[0.5px] border-[#18181B] px-2 py-2 font-sans text-[13px] uppercase text-[#E4E4E7] whitespace-pre-line">{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    );
  }
  if (section.kind === "pictures") {
    return (
      <section className="border-t-[0.5px] border-[#18181B] pt-4">
        {section.title ? <p className="mb-3 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{section.title}</p> : null}
        <div className="flex flex-wrap gap-3">
          {section.urls.map((url, index) => (
            <a key={url} href={url} target="_blank" rel="noreferrer">
              <img src={url} alt={`Photo ${index + 1}`} loading="lazy" className="h-32 w-32 rounded-md bg-[#18181B] object-cover" />
            </a>
          ))}
        </div>
      </section>
    );
  }
  if (section.kind === "checks") {
    return (
      <section className="border-t-[0.5px] border-[#18181B] pt-4">
        <p className="mb-3 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{section.title}</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {section.columns.map((column) => (
            <div key={column.title}>
              <p className="font-sans text-[12px] font-[590] uppercase text-[#E4E4E7]">{column.title}</p>
              {column.status ? <p className="font-sans text-[12px] uppercase text-[#05DF72]">{column.status}</p> : null}
              <ul className="mt-2 space-y-1">
                {column.items.map((item) => (
                  <li key={item} className="font-sans text-[12px] uppercase text-[#E4E4E7]">{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    );
  }
  if (section.kind === "note") {
    return (
      <section className="border-t-[0.5px] border-[#18181B] pt-4">
        {section.label ? <p className="font-sans text-[12px] uppercase tracking-[0.04em] text-[#71717B]">{section.label}</p> : null}
        <p className={`mt-1 max-w-3xl font-sans uppercase leading-relaxed text-[#E4E4E7] ${section.label ? "text-[13px]" : "ml-auto text-right text-[18px] font-[590]"}`}>{section.value}</p>
      </section>
    );
  }
  return (
    <div className="flex justify-end border-t-[0.5px] border-[#18181B] pt-4">
      <div className="text-right">
        <p className="font-serif text-[28px] italic text-[#E4E4E7]">{section.name}</p>
        <p className="font-sans text-[12px] uppercase tracking-[0.04em] text-[#71717B]">{section.role}</p>
      </div>
    </div>
  );
}
