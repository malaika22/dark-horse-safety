"use client";

import * as React from "react";
import { DashboardBadge, DashboardModal, DashboardTextField, DashboardToolbarButton, sentenceCase } from "@dark-horse-safety/ui";
import { crmApi, type CrmLinkChoice, type CrmPossibleJob } from "@/lib/crm-api";
import { toastApiError, toastInfo, toastSuccess } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";
import { RecordLoad, RecordSearch, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink, money } from "@/features/records/record-parts";
import type { CrmPromptAskOptions } from "./use-crm-dialogs";
import { shortItem } from "./quote-line-items";
import { MUTED, Row, Rows, count } from "./quote-parts";

/** Why a job may have come from the quote: the days between, and the items charged on both. Mileage and technician time are on most jobs, so they are not named. */
export function matchReasons({ days, same }: Pick<CrmPossibleJob, "days" | "same">) {
  const telling = same.filter((s) => !s.everyday);
  const items = telling.slice(0, 3).map((s) => `${shortItem(s.item)}${s.samePrice ? " (same price)" : ""}`);
  if (telling.length > 3) items.push(`${telling.length - 3} more`);
  return [days === 0 ? "Same day as the quote" : `${count(days, "day")} after the quote`, items.length ? `Charged on both: ${items.join(", ")}` : null];
}

/** How a job and its quote were linked. Nothing for a job that was made from the quote. */
export function LinkSource({ source }: { source?: string | null }) {
  if (source === "DATA") return <DashboardBadge variant="info">Matched from data</DashboardBadge>;
  if (source === "OFFICE") return <DashboardBadge variant="neutral">Linked by the office</DashboardBadge>;
  return null;
}

/** Links and unlinks a job and its quote, and says how it went. */
export function useQuoteLink(askPrompt: (options: CrmPromptAskOptions) => Promise<string | null>, onDone: () => void) {
  const run = async (send: () => Promise<string>) => {
    try {
      toastSuccess(await send());
      return true;
    } catch (err) {
      toastApiError(err);
      return false;
    } finally {
      // Also after a refusal: the page then shows what changed meanwhile.
      onDone();
    }
  };
  return {
    link: (quoteId: string, jobId: string) =>
      run(async () => {
        const { code, quoteNumber } = (await crmApi.linkQuoteJob(quoteId, jobId)).data;
        return `${code} is linked to quote ${quoteNumber}`;
      }),
    unlink: async (quoteId: string, job: { id: string; code: string }) => {
      const typed = await askPrompt({ title: `Unlink ${job.code} from its quote`, label: "Reason (required, kept in the history of both)", confirmLabel: "Unlink" });
      if (typed === null) return;
      const reason = typed.trim();
      if (!reason) return toastInfo("Nothing was changed: write down a reason to unlink them.");
      await run(async () => {
        const { code, quoteNumber, quoteOpen } = (await crmApi.unlinkQuoteJob(quoteId, job.id, reason)).data;
        return `${code} is no longer on quote ${quoteNumber}${quoteOpen ? ", which can be used again" : ""}`;
      });
    },
  };
}

type Props = {
  /** The record a link is made for: a quote looks for jobs, a job for a quote. */
  of: { quoteId: string } | { workOrderId: string };
  onClose: () => void;
  /** Links the one picked; true when it was saved. */
  onLink: (id: string) => Promise<boolean>;
};

/** Picks a job for a quote, or a quote for a job, of the same customer. Render it only while it is open. */
export function LinkPicker({ of, onClose, onLink }: Props) {
  const forQuote = "quoteId" in of;
  const [q, setQ] = React.useState("");
  const [date, setDate] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const { data, error, busy: loading, reload } = useRecordData(`${q}|${date}`, () => {
    const search = { q: q || undefined, date: date || undefined };
    return "quoteId" in of ? crmApi.getQuoteJobChoices(of.quoteId, search) : crmApi.getWorkOrderQuoteChoices(of.workOrderId, search);
  });
  const [thing, things] = forQuote ? ["work order", "work orders"] : ["quote", "quotes"];
  const searched = Boolean(q || date);

  const pick = async (choice: CrmLinkChoice) => {
    setBusy(true);
    if (await onLink(choice.id)) onClose();
    else setBusy(false);
  };

  return (
    <DashboardModal open onClose={onClose} title={`Link a ${thing}`} widthClassName="max-w-[720px]">
      <div data-readable className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <RecordSearch label={forQuote ? "Number, site or job type" : "Number or item"} value={q} onSearch={setQ} />
          <DashboardTextField label={forQuote ? "Day of the job" : "Day of the quote"} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </div>
        {error || !data ? (
          <RecordLoad what={things!} error={error} onRetry={reload} />
        ) : data.items.length ? (
          <>
            <p aria-live="polite" className={`font-sans ${MUTED}`}>
              {searched
                ? `${count(data.total, `${thing} of this customer fits`, `${things} of this customer fit`)} the search.`
                : `${count(data.total, thing!)} of this customer with the same item at the same price, and the job within a year after the quote. Search for any other one.`}
              {data.total > data.items.length ? ` The first ${data.items.length} are shown.` : null}
            </p>
            <div aria-busy={loading} className={loading ? "opacity-60" : undefined}>
              <Rows items={data.items} getKey={(choice) => choice.id} render={(choice) => <ChoiceRow choice={choice} forQuote={forQuote} busy={busy || loading} onPick={() => void pick(choice)} />} />
            </div>
          </>
        ) : (
          <RecordEmpty
            bare
            icon={forQuote ? "lightning" : "document"}
            title={searched ? `No ${thing} of this customer fits` : `No ${thing} can be suggested`}
            why={
              searched
                ? forQuote ? "Cancelled jobs can't be linked." : "Drafts and deleted quotes can't be linked."
                : `None of this customer's ${things} has the same item at the same price, with the job within a year after the quote. Search by number or day to link one you know of.`
            }
          />
        )}
      </div>
    </DashboardModal>
  );
}

function ChoiceRow({ choice, forQuote, busy, onPick }: { choice: CrmLinkChoice; forQuote: boolean; busy: boolean; onPick: () => void }) {
  const { id, name, day, detail, amount, match, onQuote } = choice;
  const [when, items] = match ? matchReasons(match) : [null, null];
  return (
    <Row
      title={
        <>
          <RecordLink href={forQuote ? `/operations/work-orders/${id}` : `/crm/quotes/${id}`}>{name}</RecordLink>
          {day ? <span className={MUTED}>{formatYardDate(day)}</span> : null}
          {match ? <DashboardBadge variant="success">Suggested</DashboardBadge> : null}
        </>
      }
      lines={[
        detail && detail.split(" · ").map(sentenceCase).join(" · "),
        amount == null ? null : `${money(amount)} ${forQuote ? "billed" : "quoted"}`,
        match && [when, items].filter(Boolean).join(" · "),
        onQuote ? `On quote ${onQuote}. Unlink it there first.` : null,
      ]}
      trailing={
        onQuote ? null : (
          <DashboardToolbarButton disabled={busy} aria-label={`Link ${name}`} onClick={onPick}>
            Link
          </DashboardToolbarButton>
        )
      }
    />
  );
}
