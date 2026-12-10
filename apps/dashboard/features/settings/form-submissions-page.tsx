"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@dark-horse-safety/ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formPrintPath, settingsApi, type FormSubmissionsPage } from "@/lib/settings-api";
import { fieldClass, SettingsPanel } from "./settings-frame";
import { FormsShell } from "./forms-shell";

export function FormSubmissionsPage() {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [review, setReview] = React.useState("ALL");
  const [data, setData] = React.useState<FormSubmissionsPage | null>(null);

  const load = React.useCallback(() => {
    void settingsApi.formSubmissions({ q: query || undefined, review: review === "ALL" ? undefined : review }).then((res) => setData(res.data)).catch(toastApiError);
  }, [query, review]);

  React.useEffect(() => { load(); }, [load]);

  async function markReviewed() {
    try {
      const res = await settingsApi.markSubmissionsReviewed();
      setData(res.data);
      toastSuccess("Pending submissions marked reviewed");
    } catch (error) {
      toastApiError(error);
    }
  }

  function exportCsv() {
    if (!data) return;
    const header = "Submitted,Form type,Form #,Customer,Submitted by,Attachments,Review,Source,Linked";
    const lines = data.items.map((row) => [row.submittedLabel, row.formType, row.formNumber, row.customer, row.submittedBy, row.attachments, row.review, row.source, row.linked].join(","));
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "form-submissions.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <FormsShell tab="submissions">
      <div className="flex flex-wrap items-center gap-2">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search form, number or customer" className="h-8 w-full max-w-[258px] rounded-[8px] border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#71717B]" />
        <button type="button" onClick={markReviewed} className="ml-auto btn-glass-surface h-8 rounded-[8px] px-3 font-sans text-[12px] uppercase">Marked reviewed</button>
        <button type="button" onClick={exportCsv} className="btn-glass-surface h-8 rounded-[8px] px-3 font-sans text-[12px] uppercase">Export</button>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setReview("ALL")} className={cn("rounded-[8px] border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase", review === "ALL" ? "border-white bg-white text-black" : "border-[#27272A] text-[#71717B]")}>All</button>
        <button type="button" onClick={() => setReview(review === "REJECTED" ? "ALL" : "REJECTED")} className={cn("rounded-[8px] border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase", review === "REJECTED" ? "border-white bg-white text-black" : "border-[#27272A] text-[#71717B]")}>Rejected · {data?.rejected ?? 0}</button>
        <button type="button" onClick={() => { setReview("ALL"); setQuery(""); }} className="font-sans text-[12px] uppercase text-[#71717B]">× Clear all</button>
      </div>
      <SettingsPanel className="overflow-x-auto">
        <div className="grid min-w-[980px] grid-cols-[120px_1.2fr_110px_1.3fr_120px_50px_140px_90px_100px] gap-2 border-b-[0.5px] border-[#27272A] px-4 py-2 font-sans text-[12px] uppercase text-[#71717B]">
          <span>Submitted</span><span>Form type</span><span>Form #</span><span>Customer / location</span><span>Submitted by</span><span>Att</span><span>Review</span><span>Source</span><span>Linked</span>
        </div>
        {data?.items.map((row) => (
          <button key={row.id} type="button" onClick={() => router.push(formPrintPath(row.formNumber))} className="grid min-w-[980px] grid-cols-[120px_1.2fr_110px_1.3fr_120px_50px_140px_90px_100px] items-center gap-2 border-b-[0.5px] border-[#27272A] px-4 py-3 text-left font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#27272A]">
            <span>{row.submittedLabel}</span>
            <span className="text-[#E4E4E7]">{row.formType}</span>
            <span>{row.formNumber}</span>
            <span>{row.customer}</span>
            <span>{row.submittedBy}</span>
            <span>{row.attachments}</span>
            <Review value={row.review} />
            <span className="w-fit rounded-[4px] bg-[#032E15] px-1.5 py-0.5 text-[12px] text-[#05DF72]">{row.source}</span>
            <span>{row.linked}</span>
          </button>
        ))}
      </SettingsPanel>
    </FormsShell>
  );
}

function Review({ value }: { value: string }) {
  const tone = value === "APPROVED" ? "bg-[#032E15] text-[#05DF72]" : value === "REJECTED" || value === "NEEDS CORRECTION" ? "bg-[#3B0A0D] text-[#FB2C36]" : "bg-[#352E1B] text-[#CAC897]";
  return <span className={cn("w-fit rounded-[4px] px-1.5 py-0.5 text-[12px]", tone)}>{value}</span>;
}
