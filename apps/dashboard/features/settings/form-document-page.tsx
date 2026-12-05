"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { settingsApi, type FormDocument } from "@/lib/settings-api";
import { toastApiError } from "@/lib/toast";
import { useSetHeaderBreadcrumb, useSetHeaderPageTitle } from "@/features/app-shell/header-actions-context";

export function FormDocumentPage({ id }: { id: string }) {
  const router = useRouter();
  const [doc, setDoc] = React.useState<FormDocument | null>(null);
  useSetHeaderBreadcrumb(doc ? `Settings / Form Builder / ${doc.title}` : "Settings / Form Builder");
  useSetHeaderPageTitle(doc?.title ?? "Form");

  React.useEffect(() => {
    settingsApi.formDocument(id).then((res) => setDoc(res.data)).catch((error) => toastApiError(error));
  }, [id]);

  if (!doc) {
    return (
      <div className="overflow-x-hidden bg-shell p-3 sm:p-6">
        <p className="font-sans text-[12px] uppercase tracking-[-0.02em] text-[#959597]">Loading form...</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-hidden bg-shell p-3 sm:p-6">
      <button type="button" onClick={() => router.back()} className="mb-4 rounded-md bg-[#2A2A2A] px-3 py-1.5 font-sans text-[11px] uppercase tracking-[-0.02em] text-[#FDFDFF]">
        ← Back
      </button>
      <article className="rounded-xl border border-[#2A2A2A] bg-[#141416] p-5 sm:p-8">
        <div className="mb-4 flex items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded bg-[#8B1E1E] font-sans text-[10px] font-[590] text-white">DH</span>
          <p className="font-sans text-[11px] uppercase tracking-[0.08em] text-[#FDFDFF]">Dark Horse Display</p>
        </div>
        <h1 className="font-sans text-[20px] font-[590] uppercase tracking-[-0.02em] text-[#FDFDFF]">{doc.title}</h1>
        <p className="mt-1 font-sans text-[12px] text-[#959597]">{doc.kicker}</p>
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
      <section className="border-t border-[#2A2A2A] pt-4">
        {section.title ? <p className="mb-4 font-sans text-[12px] font-[590] uppercase tracking-[-0.02em] text-[#FDFDFF]">{section.title}</p> : null}
        <div className={`grid gap-x-8 gap-y-4 ${columns}`}>
          {section.fields.map((field, fieldIndex) => (
            <div key={`${field.label}-${fieldIndex}`}>
              <p className="font-sans text-[10px] uppercase tracking-[0.04em] text-[#6F6F72]">{field.label}</p>
              <p className="mt-1 font-sans text-[13px] font-[590] uppercase tracking-[-0.02em] text-[#FDFDFF]">{field.value}</p>
            </div>
          ))}
        </div>
      </section>
    );
  }
  if (section.kind === "table") {
    return (
      <section className="border-t border-[#2A2A2A] pt-4">
        {section.title ? <p className="mb-3 font-sans text-[12px] font-[590] uppercase tracking-[-0.02em] text-[#FDFDFF]">{section.title}</p> : null}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left">
            <thead>
              <tr>
                {section.columns.map((column, columnIndex) => (
                  <th key={`${column}-${columnIndex}`} className="border-b border-[#2A2A2A] px-2 py-2 font-sans text-[10px] font-normal uppercase text-[#959597]">{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {section.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} className="border-b border-[#2A2A2A] px-2 py-2 font-sans text-[12px] uppercase text-[#FDFDFF] whitespace-pre-line">{cell}</td>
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
      <section className="border-t border-[#2A2A2A] pt-4">
        {section.title ? <p className="mb-3 font-sans text-[12px] font-[590] uppercase tracking-[-0.02em] text-[#FDFDFF]">{section.title}</p> : null}
        <div className="flex flex-wrap gap-3">
          {Array.from({ length: section.count }, (_, index) => (
            <div key={index} className="flex h-16 w-16 items-center justify-center rounded-md bg-[#2A2A2A] text-center font-sans text-[9px] uppercase text-[#959597]">
              Picture #{index + 1}
            </div>
          ))}
        </div>
      </section>
    );
  }
  if (section.kind === "checks") {
    return (
      <section className="border-t border-[#2A2A2A] pt-4">
        <p className="mb-3 font-sans text-[12px] font-[590] uppercase tracking-[-0.02em] text-[#FDFDFF]">{section.title}</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {section.columns.map((column) => (
            <div key={column.title}>
              <p className="font-sans text-[11px] font-[590] uppercase text-[#FDFDFF]">{column.title}</p>
              {column.status ? <p className="font-sans text-[10px] uppercase text-[#86EFAC]">{column.status}</p> : null}
              <ul className="mt-2 space-y-1">
                {column.items.map((item) => (
                  <li key={item} className="font-sans text-[11px] uppercase text-[#C8C8CC]">{item}</li>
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
      <section className="border-t border-[#2A2A2A] pt-4">
        {section.label ? <p className="font-sans text-[10px] uppercase tracking-[0.04em] text-[#6F6F72]">{section.label}</p> : null}
        <p className={`mt-1 max-w-3xl font-sans uppercase leading-relaxed text-[#FDFDFF] ${section.label ? "text-[12px]" : "ml-auto text-right text-[18px] font-[590]"}`}>{section.value}</p>
      </section>
    );
  }
  return (
    <div className="flex justify-end border-t border-[#2A2A2A] pt-4">
      <div className="text-right">
        <p className="font-serif text-[28px] italic text-[#FDFDFF]">{section.name}</p>
        <p className="font-sans text-[10px] uppercase tracking-[0.04em] text-[#959597]">{section.role}</p>
      </div>
    </div>
  );
}
