"use client";

import * as React from "react";
import { cn } from "@dark-horse-safety/ui";
import { RecordLink } from "@/features/records/record-parts";
import { groupChecks, type DispatchCheck } from "@/lib/dispatch-checks";
import { operationsApi, type DispatchChecksAsked } from "@/lib/operations-api";
import { toastApiError } from "@/lib/toast";
import { useDebouncedValue } from "@/lib/use-url-search";

const readDispatchChecks = (asked: DispatchChecksAsked[]) => Promise.all(asked.map((one) => operationsApi.dispatchChecks(one).then((res) => res.data.checks)));

/**
 * The checks of each choice asked about, in the same order. `ready` is false while the choice on screen has no answer
 * yet. When they can't be read it says so (`failed`) and lets the choice be saved: the API checks again and refuses by itself.
 */
export function useDispatchChecks(asked: DispatchChecksAsked[]) {
  const key = JSON.stringify(asked);
  const wanted = useDebouncedValue(key);
  const [found, setFound] = React.useState<{ key: string; results: DispatchCheck[][]; failed?: boolean }>({ key: "[]", results: [] });
  React.useEffect(() => {
    let cancelled = false;
    readDispatchChecks(JSON.parse(wanted) as DispatchChecksAsked[])
      .then((results) => !cancelled && setFound({ key: wanted, results }))
      .catch((err) => {
        if (cancelled) return;
        toastApiError(err);
        setFound({ key: wanted, results: [], failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [wanted]);
  const ready = found.key === key;
  return { ready, results: ready ? found.results : [], failed: ready && Boolean(found.failed) };
}

function Sentences({ checks, className }: { checks: DispatchCheck[]; className?: string }) {
  return (
    <ul className={cn("space-y-1 font-sans text-[13px] leading-5", className)}>
      {checks.map((check) => (
        <li key={`${check.key} ${check.text}`}>
          <RecordLink href={check.href}>{check.text}</RecordLink>
        </li>
      ))}
    </ul>
  );
}

function Folded({ title, checks, className }: { title: string; checks: DispatchCheck[]; className: string }) {
  if (!checks.length) return null;
  return (
    <details className={cn("font-sans text-[13px]", className)}>
      <summary className="cursor-pointer">{title}</summary>
      <Sentences checks={checks} className="mt-1 text-[#A1A1AA]" />
    </details>
  );
}

/** The checks of one choice, before it is saved. Nothing at all where there is nothing to check. */
export function DispatchChecks({ checks, ready = true }: { checks: DispatchCheck[] | undefined; ready?: boolean }) {
  if (!ready) return <p className="font-sans text-[13px] text-[#A1A1AA]">Checking…</p>;
  if (!checks?.length) return null;
  const { blocks, warnings, notChecked, passed } = groupChecks(checks);
  return (
    <div className="space-y-2">
      {blocks.length ? <Sentences checks={blocks} className="rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#3B2020] px-3 py-2.5 text-[#E8A0A0]" /> : null}
      {warnings.length ? <Sentences checks={warnings} className="rounded-lg border-[0.5px] border-[#CAC897]/40 bg-[#2A2618] px-3 py-2.5 text-[#CAC897]" /> : null}
      {/* The same few can't be checked on nearly every job yet, so they take one line. */}
      <Folded title={notChecked.length === 1 ? "1 thing not checked" : `${notChecked.length} things not checked`} checks={notChecked} className="text-[#A1A1AA]" />
      <Folded title={passed.length === 1 ? "1 check passed" : `${passed.length} checks passed`} checks={passed} className="text-[#ACEBCE]" />
    </div>
  );
}

/** A blocked choice needs a manager's written reason. It is kept in the job's history with their name. */
export function OverrideReason({ label = "Reason to go ahead anyway", value, onChange }: { label?: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="flex flex-col gap-2">
      <span className="font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">{label} *</span>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={3}
        maxLength={2000}
        className="min-h-[72px] w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] text-[#E4E4E7] outline-none"
      />
      <span className="font-sans text-[12px] text-[#A1A1AA]">Kept with your name in the job&apos;s history and in Settings, Override Log.</span>
    </label>
  );
}
