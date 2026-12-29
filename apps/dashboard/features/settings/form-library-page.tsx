"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@dark-horse-safety/ui";
import { AdminOnlyNote, settingsPageClass, useIsAdmin } from "./settings-frame";
import { toastApiError } from "@/lib/toast";
import { formTemplatePath, settingsApi, type FormLibraryPage } from "@/lib/settings-api";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";

const TABS = [
  { id: "library", href: "/settings/forms", label: "Form library" },
  { id: "submissions", href: "/settings/forms/submissions", label: "Submissions" },
  { id: "rules", href: "/settings/forms/rules", label: "Required form rules" },
  { id: "archived", href: "/settings/forms/archived", label: "Archived GoCanvas" },
];

const CHIPS = ["ALL", "FIELD SAFETY", "FLEET & ASSETS", "OPERATIONS", "PURCHASING", "ARCHIVED"];

export function FormLibraryPage() {
  const isAdmin = useIsAdmin();
  const router = useRouter();
  const [category, setCategory] = React.useState("ALL");
  const [data, setData] = React.useState<FormLibraryPage | null>(null);

  React.useEffect(() => {
    if (category === "ARCHIVED") return;
    void settingsApi.formLibrary(category === "ALL" ? undefined : category).then((res) => setData(res.data)).catch(toastApiError);
  }, [category]);

  const summary = data?.summary;

  return (
    <div className={settingsPageClass}>
      <AdminOnlyNote />
      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Form templates</h3>
          {isAdmin ? <button type="button" onClick={() => router.push("/settings/forms/builder")} className="rounded-[8px] border-[0.5px] border-[#27272A] px-3 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">New template</button> : null}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {TABS.map((tab) => (
            <Link key={tab.id} href={tab.href} className={cn("rounded-[8px] px-3 py-1 font-sans text-[12px] uppercase", tab.id === "library" ? "bg-white text-black" : "text-[#71717B]")}>
              {tab.label}
            </Link>
          ))}
        </div>
        {summary ? (
          <div className="mt-4 grid grid-cols-2 divide-x divide-white/10 overflow-hidden rounded-lg border-[0.5px] border-[#27272A] sm:grid-cols-5">
            <Stat value={summary.activeTemplates} label="Active templates" />
            <Stat value={summary.submissions} label="Submissions" />
            <Stat value={summary.missingRequired} label="Missing required" />
            <Stat value={summary.failedImports} label="Failed imports" />
            <Stat value={summary.pendingReview} label="Pending review" />
          </div>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-2">
          {CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => {
                if (chip === "ARCHIVED") {
                  router.push("/settings/forms/archived");
                  return;
                }
                setCategory(chip);
              }}
              className={cn("rounded-[8px] px-3 py-1 font-sans text-[12px] uppercase", category === chip ? "bg-white text-black" : "bg-[#27272A] text-[#E4E4E7]")}
            >
              {chip}
            </button>
          ))}
        </div>
        <div className="mt-5 grid gap-6 sm:grid-cols-3 lg:grid-cols-5">
          {data?.items.map((item) => (
            <button key={item.id} type="button" onClick={() => router.push(formTemplatePath(item.name))} className="text-left">
              <FolderIcon />
              <p className="mt-2 truncate font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{item.name}</p>
              <p className="font-sans text-[12px] uppercase text-[#71717B]">{item.submissions?.toLocaleString("en-US") ?? "—"} submissions</p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function Stat({ value, label }: { value: number | null; label: string }) {
  return (
    <div className="bg-[#141416] px-4 py-3">
      <p className="font-sans text-[12px] uppercase tracking-[0.08em] text-[#71717B]">{label}</p>
      <p className="font-sans text-[28px] font-[590] text-[#E4E4E7]">{value ?? "—"}</p>
      {value === null ? <p className="font-sans text-[12px] uppercase text-[#71717B]">Not tracked</p> : null}
    </div>
  );
}

function FolderIcon() {
  // Figma 916:61406 "Folder"
  const mask = { maskImage: 'url("/figma/folder/mask.svg")', maskSize: "128px 107.574px", maskRepeat: "no-repeat" } as const;
  return (
    <div className="relative h-[107.574px] w-[128px]" aria-hidden="true">
      <div className="absolute left-0 top-0 h-[114.111px] w-[128px]" style={mask}>
        <img src="/figma/folder/back.png" alt="" width={128} height={107.574} className="absolute inset-[0_0_5.73%_0] block size-full max-w-none" />
      </div>
      <div className="absolute left-[38.76px] top-[4.23px] flex h-[99.286px] w-[80.162px] items-center justify-center">
        <div className="rotate-[5.51deg] skew-x-[-1.17deg]"><div className="bg-[#ffffffcc] h-[93.2px] w-[69.6px] rounded-[6.361px] shadow-[0px_6.408px_4.771px_-2.385px_#004c760f]" style={{ ...mask, maskPosition: "-38.762px -4.232px" }} /></div>
      </div>
      <div className="absolute left-[9.68px] top-0 flex h-[99.741px] w-[80.978px] items-center justify-center">
        <div className="rotate-[-5.97deg] skew-x-[1.26deg]"><div className="bg-[#ffffffcc] h-[93.2px] w-[69.6px] rounded-[6.361px] shadow-[0px_6.408px_4.771px_-2.385px_#004c760f]" style={{ ...mask, maskPosition: "-9.678px 0px" }} /></div>
      </div>
      <div className="absolute left-0 top-[19px] h-[89.328px] w-[128px] overflow-hidden rounded-[9.804px] shadow-[0px_-1.753px_7.011px_0px_#2222224d]" style={{ ...mask, maskPosition: "0px -19px" }}>
        <div className="absolute inset-0" style={{ backgroundImage: "linear-gradient(180deg, rgb(137,137,137) -85.79%, rgb(53,53,53) 66.623%)" }} />
        <div className="absolute inset-0 opacity-5 mix-blend-multiply" style={{ backgroundImage: 'url("/figma/folder/front.png")', backgroundSize: "224.367px 224.367px" }} />
        <div className="absolute inset-0 rounded-[inherit] shadow-[inset_0px_0.657px_0.876px_0px_#ffffff4d,inset_0px_-3.506px_14.023px_0px_#22222259]" />
      </div>
      <div className="absolute left-0 top-[94.23px] h-[2.451px] w-[128px] bg-[#ffffff1a]" />
      <div className="absolute left-0 top-[99.27px] h-[2.451px] w-[128px] bg-[#ffffff1a]" />
    </div>
  );
}
