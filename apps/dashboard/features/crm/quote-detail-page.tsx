"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardToolbarButton, nameCase, personCase, type DashboardMenuItem } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi, downloadPdf, downloadXlsx, type CrmQuoteOverview } from "@/lib/crm-api";
import { toastApiError, toastInfo, toastSuccess } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { sessionDisplayName, useSession } from "@/features/app-shell/session-context";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { RecordHeader, RecordLink, RecordMenu, money } from "@/features/records/record-parts";
import { MissingParts } from "@/features/records/missing-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import { HistoryTimeline } from "@/features/records/history-timeline";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { LinkPicker, useQuoteLink } from "./quote-link";
import { useCrmDialogs } from "./use-crm-dialogs";
import { SendQuoteModal, type SendQuotePayload } from "./send-quote-modal";
import {
  MarkAsAcceptedModal,
  QuoteCompareVersionsModal,
  QuotePreviewOverlay,
  QuoteSendFailedModal,
  QuoteSentSuccessModal,
  QuoteVersionHistoryModal,
  previewOf,
  type CompareVersionRow,
  type MarkAcceptedPayload,
  type QuoteVersionListItem,
} from "./quote-flow-modals";
import type { EditedLine } from "./quote-line-items";
import { MUTED, ago, plainSubject, quoteRates, quoteStatus, quoteTotals } from "./quote-parts";
import { ActivityTab, FormTab, JobsTab, OtherQuotesTab, OverviewTab } from "./quote-tabs";

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? "").split(",").pop() ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

const SEND_FAILED = "Delivery failed: the recipient's mail server rejected the message. Check the address and try again.";

/** Another quote opens clean, on its own address. */
export function QuoteDetailPage({ quoteId }: { quoteId: string }) {
  return <QuotePage key={quoteId} quoteId={quoteId} />;
}

function QuotePage({ quoteId }: { quoteId: string }) {
  const router = useRouter();
  const canManage = useCanManage();
  const { user } = useSession();
  const [tab, setTab] = useRecordTab();
  const [quote, setQuote] = React.useState<CrmQuoteOverview | null>(null);
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  const [version, setVersion] = React.useState(0);

  const [dialog, setDialog] = React.useState<"send" | "sent" | "sendFailed" | "accept" | "preview" | "history" | "compare" | "link" | null>(null);
  const close = () => setDialog(null);
  const [failReason, setFailReason] = React.useState("");
  const [lastSend, setLastSend] = React.useState<{ recipient: string; versionLabel: string; supersedeWarning: string | null } | null>(null);
  const [versions, setVersions] = React.useState<QuoteVersionListItem[]>([]);
  const [compared, setCompared] = React.useState<{ leftLabel: string; rightLabel: string; rows: CompareVersionRow[] }>({ leftLabel: "V1", rightLabel: "V2", rows: [] });

  useSetHeaderBreadcrumb(quote ? `Sales / Quotes / ${quote.quoteNumber}` : "Sales / Quotes / Detail");
  useSetHeaderActions(null, [quoteId]);

  const reload = () => {
    setError(null);
    setVersion((v) => v + 1);
  };

  const { askPrompt, dialogs } = useCrmDialogs();
  const { link, unlink } = useQuoteLink(askPrompt, reload);
  const history = useRecordData(`${quoteId}@${version}`, () => crmApi.getQuoteHistory(quoteId));

  // A reload keeps the page (and the open tab) on screen until the new data is in.
  React.useEffect(() => {
    let live = true;
    crmApi
      .getQuoteOverview(quoteId)
      .then((res) => live && setQuote(res.data))
      .catch((err: unknown) => {
        if (!live) return;
        toastApiError(err);
        setError({ message: err instanceof Error ? err.message : "Couldn't load this quote", missing: err instanceof ApiError && err.status === 404 });
      });
    return () => {
      live = false;
    };
  }, [quoteId, version]);

  if (!quote) {
    return (
      <OpsDetailStateGate
        loading={!error}
        skeleton={<RecordSkeleton what="the quote" facts={5} tabs={6} />}
        error={error?.message}
        errorTitle={error?.missing ? "Quote not found" : undefined}
        backHref={error?.missing ? listBackHref("/crm/quotes") : undefined}
        onRetry={error?.missing ? undefined : reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }

  const status = quote.status.toUpperCase();
  const revision = quote.revision ?? 1;
  const rates = quoteRates(quote.notes);
  const { total } = quoteTotals(quote.amount, quote.lineItems ?? [], rates);
  const isClient = Boolean(quote.clientForm);
  const salesperson = quote.owner ? [quote.owner.firstName, quote.owner.lastName].filter(Boolean).join(" ") || quote.owner.email : (quote.clientForm?.salesperson ?? quote.ownerName);
  const contactName = quote.contact?.fullName ?? quote.sourceContact?.name ?? null;
  const contactEmail = quote.contact?.email ?? quote.sourceContact?.email ?? quote.customer?.email ?? null;
  const recipient = [contactEmail ? contactName : null, contactEmail].filter(Boolean).join(" · ");
  const firstJob = quote.workOrders[0];
  // Managers only, as on the server. A draft was not sent, so no job can have come from it.
  const links = canManage && status !== "DRAFT" ? { link: (job: { id: string }) => void link(quoteId, job.id), unlink: (job: { id: string; code: string }) => void unlink(quoteId, job), pick: () => setDialog("link") } : undefined;
  const becameJob = Boolean(firstJob) || status === "CONVERTED";

  /** Runs one action, says how it went, and loads the quote again. */
  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      toastSuccess(done);
      reload();
      return true;
    } catch (err) {
      toastApiError(err);
      return false;
    }
  };

  const send = async (payload: SendQuotePayload) => {
    try {
      const attachmentIds: string[] = [];
      for (const file of payload.files) {
        const { data } = await crmApi.uploadQuoteAttachment(quoteId, { fileName: file.name, mimeType: file.type || undefined, contentBase64: await toBase64(file) });
        attachmentIds.push(data.id);
      }
      await crmApi.sendQuote(quoteId, {
        to: payload.recipient.split(/[·•]/).pop()?.trim() || payload.recipient,
        subject: payload.subject,
        message: payload.message,
        attachPdf: payload.attachPdf,
        ...(attachmentIds.length ? { attachmentIds } : {}),
        schedule: payload.schedule,
        scheduledAt: payload.schedule === "later" ? payload.scheduledAt : undefined,
      });
      reload();
      if (payload.schedule === "later") {
        toastSuccess(`Quote will be sent ${formatYardDateTime(payload.scheduledAt)}`);
        return;
      }
      setLastSend({
        recipient: payload.recipient,
        versionLabel: `Quote V${revision}`,
        supersedeWarning: quote.sentAt && revision > 1 ? `The customer previously received V${revision - 1}. Sending V${revision} supersedes it.` : null,
      });
      setDialog("sent");
    } catch (err) {
      setFailReason(err instanceof Error && err.message ? err.message : SEND_FAILED);
      setDialog("sendFailed");
    }
  };

  const markWon = async (payload: MarkAcceptedPayload) => {
    const note = [
      `[ACCEPTED] By ${payload.acceptedBy} on ${payload.dateAccepted} via ${payload.how.replace(/_/g, " ")}`,
      payload.reference ? `Ref: ${payload.reference}` : null,
      payload.note || null,
    ]
      .filter(Boolean)
      .join(" · ");
    const saved = await run(async () => {
      await crmApi.updateQuote(quoteId, {
        notes: [quote.notes?.trim(), note].filter(Boolean).join("\n"),
        ...(payload.reference ? { hasPo: true, poNumber: payload.reference } : {}),
      });
      await crmApi.markQuoteWon(quoteId);
    }, "Quote marked as won");
    if (!saved) throw new Error("Not saved");
  };

  const saveItems = (lineItems: EditedLine[]) => run(() => crmApi.updateQuote(quoteId, { lineItems }), "Items saved");

  const openHistory = async () => {
    try {
      setVersions((await crmApi.listQuoteVersions(quoteId)).data.versions);
      setDialog("history");
    } catch (err) {
      toastApiError(err);
    }
  };
  const openCompare = async () => {
    try {
      const { data } = await crmApi.compareQuoteVersions(quoteId);
      setCompared({ leftLabel: data.left.label, rightLabel: data.right.label, rows: data.rows });
      setDialog("compare");
    } catch (err) {
      toastApiError(err);
    }
  };

  const download = async (format: "pdf" | "xlsx") => {
    try {
      const { data } = await crmApi.exportQuotes({ ids: quoteId, format });
      if (format === "pdf" && data.pdf) downloadPdf(data.pdf, data.filename || `${quote.quoteNumber}.pdf`);
      else if (format === "xlsx" && data.xlsx) downloadXlsx(data.xlsx, data.filename || `${quote.quoteNumber}.xlsx`);
      else toastInfo("There was no file to download");
    } catch (err) {
      toastApiError(err);
    }
  };

  const emailMyself = async () => {
    if (!user?.email) return toastInfo("No email on your account");
    try {
      await crmApi.sendQuote(quoteId, {
        to: user.email,
        subject: `Copy of ${quote.quoteNumber}`,
        message: `Copy of quote ${quote.quoteNumber} for your records.`,
        attachPdf: true,
        copyOnly: true,
      });
      toastSuccess("Copy emailed to you");
    } catch (err) {
      toastApiError(err);
    }
  };

  const duplicate = async () => {
    try {
      const { data } = await crmApi.duplicateQuote(quoteId);
      toastSuccess("Quote duplicated as a draft");
      router.push(`/crm/quotes/${data.id}`);
    } catch (err) {
      toastApiError(err);
    }
  };
  const deleteDraft = async () => {
    try {
      await crmApi.archiveQuote(quoteId);
      toastSuccess("Draft deleted");
      router.push("/crm/quotes");
    } catch (err) {
      toastApiError(err);
    }
  };

  const logFollowUp = async () => {
    if (!quote.customer) return router.push("/crm/sales/new");
    const followUpAt = new Date();
    followUpAt.setDate(followUpAt.getDate() + 2);
    try {
      const { data } = await crmApi.createSalesActivity({
        type: "EMAIL",
        subject: `Follow up on ${quote.quoteNumber}`,
        customerId: quote.customer.id,
        contactId: quote.contact?.id,
        linkedQuoteId: quote.id,
        notes: `Follow up after sending ${quote.quoteNumber}`,
        followUpAt: followUpAt.toISOString(),
        activityAt: new Date().toISOString(),
      });
      toastSuccess("Follow-up logged");
      close();
      router.push(`/crm/sales/${data.id}`);
    } catch (err) {
      toastApiError(err);
      router.push(`/crm/sales/new?customerId=${quote.customer.id}&quoteId=${quote.id}`);
    }
  };
  const copyLink = () => {
    const url = `${window.location.origin}/crm/quotes/${quoteId}`;
    navigator.clipboard.writeText(url).then(() => toastSuccess("Link copied"), () => toastInfo(url));
  };

  // One main action and at most one beside it, by where the quote is; the rest is in the menu.
  const actions: Record<string, DashboardMenuItem> = {
    send: { id: "send", label: quote.sentAt ? "Send again" : "Send to customer", onSelect: () => setDialog("send") },
    ...(quote.scheduledSendAt ? { unschedule: { id: "unschedule", label: "Cancel the scheduled send", onSelect: () => void run(() => crmApi.cancelQuoteSchedule(quoteId), "Scheduled send cancelled") } } : {}),
    preview: { id: "preview", label: "Preview the customer's copy", onSelect: () => setDialog("preview") },
    job: { id: "job", label: "Open work order", onSelect: () => firstJob && router.push(`/operations/work-orders/${firstJob.id}`) },
    edit: { id: "edit", label: isClient ? "Edit contact and dates" : "Edit quote", onSelect: () => router.push(`/crm/quotes/${quoteId}/edit`) },
    duplicate: { id: "duplicate", label: "Duplicate as a new draft", onSelect: () => void duplicate() },
    pdf: { id: "pdf", label: "Download PDF", onSelect: () => void download("pdf") },
    xlsx: { id: "xlsx", label: "Download Excel", onSelect: () => void download("xlsx") },
    print: {
      id: "print",
      label: "Print the customer's copy",
      onSelect: () => {
        setDialog("preview");
        window.setTimeout(() => window.print(), 400);
      },
    },
    copy: { id: "copy", label: "Email a copy to myself", onSelect: () => void emailMyself() },
    history: { id: "history", label: "Version history", onSelect: () => void openHistory() },
    compare: { id: "compare", label: "Compare versions", onSelect: () => void openCompare() },
    // Managers only, as on the server.
    ...(canManage
      ? {
          ...(status === "WON" ? {} : { won: { id: "won", label: "Mark as won", onSelect: () => setDialog("accept") } }),
          ...(status === "LOST" ? {} : { lost: { id: "lost", label: "Mark as lost", onSelect: () => void run(() => crmApi.markQuoteLost(quoteId), "Quote marked as lost") } }),
          // The work order form takes it from here: it is filled in from the quote.
          convert: {
            id: "convert",
            label: becameJob ? "Make another work order" : "Turn into a work order",
            onSelect: () => router.push(`/operations/work-orders/new?quoteId=${encodeURIComponent(quoteId)}${becameJob ? "&another=1" : ""}`),
          },
          ...(links ? { link: { id: "link", label: firstJob ? "Link another work order" : "Link a work order", onSelect: links.pick } } : {}),
          // Only drafts can be deleted; the server refuses the rest.
          ...(status === "DRAFT" ? { delete: { id: "delete", label: "Delete draft", destructive: true, onSelect: () => void deleteDraft() } } : {}),
        }
      : {}),
  };
  const [main, second] = firstJob
    ? ["job"]
    : status === "DRAFT"
      ? ["send", "preview"]
      : status === "LOST" || status === "EXPIRED"
        ? ["duplicate"]
        : status === "WON"
          ? [canManage ? "convert" : "preview"]
          : canManage
            ? ["won", "lost"]
            : ["send"];
  const menu = Object.keys(actions)
    .filter((key) => key !== main && key !== second && (key !== "job" || firstJob))
    .map((key) => actions[key]!);
  const button = (key: string | undefined, primary?: boolean) => {
    const action = key ? actions[key] : undefined;
    return action ? (
      <DashboardToolbarButton variant={primary ? "primary" : undefined} onClick={action.onSelect}>
        {key === "preview" ? "Preview" : action.label}
      </DashboardToolbarButton>
    ) : null;
  };

  const dates = [quote.sentAt ?? quote.createdAt, quote.sentAt ? "Sent" : "Written"] as const;
  const recorded = [
    ...(quote.sentAt && quote.sentAt !== quote.createdAt ? [{ id: "sent", at: quote.sentAt, label: "Quote sent" }] : []),
    { id: "written", at: quote.createdAt, label: "Quote written" },
  ];
  const preview = previewOf(quote);
  const jobs = quote.workOrders.length || quote.possibleJobs.length;
  const activity = quote.activities.length + quote.tasks.length + quote.attachments.length;

  return (
    <OpsDetailStateGate>
      <div className="space-y-4 bg-shell p-3 sm:p-5" data-readable>
        <RecordHeader
          title={quote.customer ? nameCase(quote.customer.name) : "No customer"}
          code={`Quote ${quote.quoteNumber}${revision > 1 ? ` · version ${revision}` : ""}`}
          status={quoteStatus(status)}
          statusNote={
            quote.customer ? (
              <RecordLink href={`/crm/accounts/${quote.customer.id}`} className={`font-sans ${MUTED}`}>
                Customer page
              </RecordLink>
            ) : null
          }
          clientRecord={isClient ? "The client's own quote: its items and prices stay as they wrote them" : false}
          facts={[
            { label: "Quote for", value: quote.subject ? plainSubject(quote.subject) : null },
            { label: "Total", value: <span className="whitespace-nowrap text-[18px] font-[590] leading-6 tabular-nums">{money(total)}</span> },
            {
              label: dates[1],
              value: (
                <>
                  {formatYardDate(dates[0])}
                  <span className={`block ${MUTED}`}>{ago(dates[0])}</span>
                </>
              ),
            },
            { label: "Salesperson", value: salesperson ? personCase(salesperson) : null },
            { label: "Contact", value: contactName ? personCase(contactName) : null },
          ]}
          actions={
            <>
              {button(main, true)}
              {button(second)}
              <RecordMenu items={menu} />
            </>
          }
        />

        {quote.scheduledSendAt ? (
          quote.scheduledError ? (
            <p role="alert" className="rounded-lg border-[0.5px] border-[#6B5520] bg-[#3A3018] px-4 py-3 font-sans text-[14px] leading-5 text-[#E6D7A2]">
              Planned for {formatYardDateTime(quote.scheduledSendAt)}. {quote.scheduledError}
            </p>
          ) : (
            <p className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3 font-sans text-[14px] leading-5 text-[#E4E4E7]">
              Will be emailed to {quote.scheduledTo} on {formatYardDateTime(quote.scheduledSendAt)}.
            </p>
          )
        ) : null}
        <MissingParts of={quote} onRetry={reload} />
        <RecordTabs
          label={`Quote ${quote.quoteNumber}`}
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "overview", label: "Overview", render: () => <OverviewTab quote={quote} rates={rates} canEditItems={!isClient && status !== "CONVERTED"} onSaveItems={saveItems} openTab={setTab} links={links} /> },
            { id: "jobs", label: quote.workOrders.length || !jobs ? "Jobs" : "Possible jobs", count: jobs, render: () => <JobsTab quote={quote} rates={rates} links={links} /> },
            { id: "quotes", label: "Customer's other quotes", count: quote.otherQuotes.length, render: () => <OtherQuotesTab quote={quote} /> },
            { id: "activity", label: "Activity & files", count: activity, render: () => <ActivityTab quote={quote} /> },
            { id: "form", label: "Client's quote form", count: quote.clientForm ? 1 : 0, render: () => <FormTab quote={quote} /> },
            {
              id: "history",
              label: "History",
              // Unknown while the changes could not be loaded; the tab says so.
              count: history.data ? recorded.length + history.data.total : undefined,
              render: () =>
                history.busy && !history.data ? (
                  <RecordLoad what="history" error={null} onRetry={history.reload} />
                ) : (
                  <HistoryTimeline history={history.data} recorded={recorded} recordedBy={isClient ? "From the client's record" : undefined} onRetry={history.reload} />
                ),
            },
          ]}
        />
      </div>

      {dialogs}
      {dialog === "link" ? <LinkPicker of={{ quoteId }} onClose={close} onLink={(jobId) => link(quoteId, jobId)} /> : null}
      <SendQuoteModal
        open={dialog === "send"}
        onClose={() => setDialog((d) => (d === "send" ? null : d))}
        defaultRecipient={recipient}
        defaultSubject={`Quote ${quote.quoteNumber} from Dark Horse Safety: ${money(total)}`}
        defaultMessage={[
          `Hi ${contactName ? personCase(contactName.split(/\s+/)[0]!) : "there"},`,
          `Here is quote ${quote.quoteNumber} for ${money(total)}${quote.expiresAt ? `, valid until ${formatYardDate(quote.expiresAt)}` : ""}.`,
          "Let me know if you have any questions.",
          `${quote.owner && salesperson ? salesperson : sessionDisplayName(user)}\nDark Horse Safety`,
        ].join("\n\n")}
        onPreview={() => setDialog("preview")}
        onConfirm={send}
      />
      <QuoteSentSuccessModal
        open={dialog === "sent"}
        onClose={close}
        recipient={lastSend?.recipient ?? recipient}
        versionLabel={lastSend?.versionLabel ?? `Quote V${revision}`}
        sentAt={quote.sentAt ?? new Date()}
        supersedeWarning={lastSend?.supersedeWarning}
        quoteId={quote.id}
        onLogFollowUp={() => void logFollowUp()}
        onCopyLink={copyLink}
      />
      <QuoteSendFailedModal
        open={dialog === "sendFailed"}
        onClose={close}
        errorReason={failReason}
        onDownloadManual={() => {
          close();
          void download("pdf");
        }}
        onEditRecipient={() => setDialog("send")}
        onRetry={() => setDialog("send")}
      />
      <MarkAsAcceptedModal open={dialog === "accept"} onClose={() => setDialog((d) => (d === "accept" ? null : d))} defaultAcceptedBy={recipient} onConfirm={markWon} />
      <QuotePreviewOverlay open={dialog === "preview"} onClose={close} {...preview} onPrint={() => window.print()} onDownload={() => void download("pdf")} />
      <QuoteVersionHistoryModal
        open={dialog === "history"}
        onClose={() => setDialog((d) => (d === "history" ? null : d))}
        quoteNumber={quote.quoteNumber}
        customer={quote.customer?.name ?? ""}
        versions={versions}
        onCompare={() => void openCompare()}
        onOpenCurrent={() => {
          close();
          reload();
        }}
      />
      <QuoteCompareVersionsModal
        open={dialog === "compare"}
        onClose={() => setDialog((d) => (d === "compare" ? null : d))}
        leftLabel={compared.leftLabel}
        rightLabel={compared.rightLabel}
        rows={compared.rows}
        onKeepLeft={close}
        onSendRight={() => setDialog("send")}
      />
    </OpsDetailStateGate>
  );
}
