"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn, DashboardDataTable, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formPrintPath, settingsApi, type FormSubmission, type FormSubmissionsPage } from "@/lib/settings-api";
import { AdminOnlyNote, SettingsStatusBadge, useIsAdmin } from "./settings-frame";
import { FormsShell } from "./forms-shell";
import { useUrlSearch } from "@/lib/use-url-search";

export function FormSubmissionsPage() {
  const isAdmin = useIsAdmin();
  const router = useRouter();
  const [query, setQuery] = useUrlSearch();
  const [review, setReview] = React.useState("ALL");
  const [data, setData] = React.useState<FormSubmissionsPage | null>(null);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(() => {
    void settingsApi.formSubmissions({ q: query || undefined, review: review === "ALL" ? undefined : review }).then((res) => setData(res.data)).catch(toastApiError).finally(() => setLoading(false));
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
    const lines = data.items.map((row) => [row.submittedLabel, row.formType, row.formNumber, row.customer, row.submittedBy, row.attachments ?? "", row.review, row.source, row.linked].join(","));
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
      <AdminOnlyNote />
      <div className="flex flex-wrap items-center gap-2">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search form, number or customer" className="h-8 w-full max-w-[258px] rounded-[8px] border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#71717B]" />
        {isAdmin ? <button type="button" onClick={markReviewed} className="ml-auto btn-glass-surface h-8 rounded-[8px] px-3 font-sans text-[12px] uppercase">Marked reviewed</button> : null}
        <button type="button" onClick={exportCsv} className={`${isAdmin ? "" : "ml-auto "}btn-glass-surface h-8 rounded-[8px] px-3 font-sans text-[12px] uppercase`}>Export</button>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setReview("ALL")} className={cn("rounded-[8px] border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase", review === "ALL" ? "border-white bg-white text-black" : "border-[#27272A] text-[#71717B]")}>All</button>
        <button type="button" onClick={() => setReview(review === "REJECTED" ? "ALL" : "REJECTED")} className={cn("rounded-[8px] border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase", review === "REJECTED" ? "border-white bg-white text-black" : "border-[#27272A] text-[#71717B]")}>Rejected · {data?.rejected ?? 0}</button>
        <button type="button" onClick={() => { setReview("ALL"); setQuery(""); }} className="font-sans text-[12px] uppercase text-[#71717B]">× Clear all</button>
      </div>
      <DashboardDataTable
        fixedLayout
        columns={columns}
        rows={data?.items ?? []}
        getRowId={(row) => row.id}
        onRowClick={(row) => router.push(formPrintPath(row.formNumber))} rowHref={(row) => formPrintPath(row.formNumber)}
        emptyMessage={loading ? "Loading submissions..." : "No submissions match these filters."}
      />
    </FormsShell>
  );
}

const columns: DashboardDataTableColumn<FormSubmission>[] = [
  { id: "submitted", header: "Submitted", width: "11%", cell: (row) => row.submittedLabel },
  { id: "type", header: "Form type", width: "16%", cell: (row) => row.formType },
  { id: "number", header: "Form #", width: "9%", cell: (row) => row.formNumber },
  { id: "customer", header: "Customer / location", width: "18%", cell: (row) => row.customer },
  { id: "by", header: "Submitted by", width: "12%", cell: (row) => row.submittedBy },
  { id: "att", header: "Att", width: "5%", align: "center", cell: (row) => (row.attachments == null ? "—" : String(row.attachments)) },
  { id: "review", header: "Review", width: "13%", cell: (row) => <SettingsStatusBadge value={row.review} /> },
  { id: "source", header: "Source", width: "8%", cell: (row) => <SettingsStatusBadge value={row.source} /> },
  { id: "linked", header: "Linked", width: "8%", cell: (row) => row.linked },
];
