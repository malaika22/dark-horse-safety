"use client";

import * as React from "react";
import { DashboardBadge, DashboardDrawer, DashboardToolbarButton, cn, nameCase, personCase, sentenceCase, useConfirm, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { assetUrl } from "@/lib/api";
import { crmApi, type CrmExpense, type CrmExpenseState } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { rangeText } from "@/features/dashboard/period-picker";
import { ReasonDialog } from "@/features/forms/form-review";
import { HistoryTimeline } from "@/features/records/history-timeline";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { Facts, MapLink, RecordLink, money } from "@/features/records/record-parts";
import { ExpenseForm } from "./expense-form";

export const EXPENSE_STATE: Record<CrmExpenseState, { label: string; variant: DashboardBadgeVariant }> = {
  waiting: { label: "Waiting", variant: "warning" },
  returned: { label: "Sent back", variant: "error" },
  approved: { label: "Approved", variant: "success" },
  draft: { label: "Draft", variant: "neutral" },
  client: { label: "Client record", variant: "neutral" },
};

/** Who approved it or sent it back. */
export function decisionWords({ decision, state }: CrmExpense) {
  if (!decision) return state === "approved" ? "Approved, by whom was not recorded" : null;
  if (decision.action === "approvedAlone") return "Approved by itself: a small amount with a receipt";
  return `${decision.action === "returned" ? "Sent back" : "Approved"} by ${personCase(decision.by)}`;
}

const pictures = (n: number) => `${n} receipt ${n === 1 ? "picture" : "pictures"}`;

function Receipt({ expense }: { expense: CrmExpense }) {
  const { receiptUrl, receiptFileName, statement } = expense;
  if (!receiptUrl) {
    return (
      <p className="font-sans text-[14px] leading-5 text-[#A1A1AA]">
        {expense.receipt === "statement"
          ? `The receipt is with the client's card statement form${statement?.pictures ? `, which has ${pictures(statement.pictures)} for all its expenses` : ""}. Those pictures are not in this app.`
          : expense.noReceipt
            ? `No receipt: ${expense.missingReceiptReason || "no reason was written"}`
            : "No receipt attached yet"}
      </p>
    );
  }
  // Only a web address: a stored one could be anything.
  const href = /^(https?:\/\/|\/)/i.test(receiptUrl) ? assetUrl(receiptUrl) : null;
  const name = receiptFileName || "Receipt";
  if (!href) return <p className="font-sans text-[14px] text-[#A1A1AA]">{name}</p>;
  const pdf = /\.pdf($|\?)/i.test(receiptUrl);
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn("block font-sans text-[14px] text-[#E4E4E7]", pdf && "page-link")}>
      {pdf ? (
        `Open the receipt: ${name}`
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={href} alt={`Receipt, ${name}`} className="max-h-[420px] w-full rounded-lg bg-[#18181B] object-contain" />
      )}
    </a>
  );
}

/** One expense: everything stored about it, its receipt, who decided, and what the reader may do. */
export function ExpensePanel({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const canManage = useCanManage();
  const { data: expense, error, reload } = useRecordData(id, () => crmApi.getExpense(id));
  const history = useRecordData(id, () => crmApi.getExpenseHistory(id));
  const [dialog, setDialog] = React.useState<"edit" | "return" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const changed = () => {
    setDialog(null);
    reload();
    history.reload();
    onChanged();
  };
  async function decide(step: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await step();
      toastSuccess(done);
      changed();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }
  const canDelete = canManage && expense && !expense.clientRecord;
  async function remove() {
    if (!expense || !(await confirm(`Delete this ${money(expense.amount)} expense? It leaves every list and total.`, { confirmLabel: "Delete expense", destructive: true }))) return;
    setBusy(true);
    try {
      await crmApi.archiveExpense(id);
      toastSuccess("Expense deleted");
      onChanged();
      onClose();
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  }
  const canApprove = canManage && (expense?.state === "waiting" || expense?.state === "returned");
  const canReturn = canManage && (expense?.state === "waiting" || expense?.state === "approved");

  return (
    <DashboardDrawer
      open
      onClose={onClose}
      title={expense ? `Expense ${expense.clientRecord ? formatYardDate(expense.day) : expense.code}` : "Expense"}
      widthClassName="max-w-xl"
      footer={
        expense && (canApprove || canReturn || canDelete || expense.canEdit) ? (
          <div className="flex flex-wrap justify-end gap-2">
            {canDelete ? <DashboardToolbarButton disabled={busy} onClick={() => void remove()}>Delete</DashboardToolbarButton> : null}
            {expense.canEdit ? <DashboardToolbarButton onClick={() => setDialog("edit")}>{expense.state === "draft" ? "Edit or hand in" : "Edit"}</DashboardToolbarButton> : null}
            {canReturn ? <DashboardToolbarButton onClick={() => setDialog("return")}>Send back</DashboardToolbarButton> : null}
            {canApprove ? (
              <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void decide(() => crmApi.approveExpense(id), "Expense approved")}>
                Approve
              </DashboardToolbarButton>
            ) : null}
          </div>
        ) : null
      }
    >
      {confirmDialog}
      {!expense ? (
        <RecordLoad what="this expense" error={error} onRetry={reload} />
      ) : (
        <div className="space-y-5">
          <div className="font-sans">
            <p className="text-[22px] font-[590] leading-7 text-[#E4E4E7]">{money(expense.amount)}</p>
            <p className="text-[14px] text-[#E4E4E7]">{expense.merchant ? nameCase(expense.merchant) : "The statement names no vendor"}</p>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[#A1A1AA]">
              <DashboardBadge variant={EXPENSE_STATE[expense.state].variant}>{EXPENSE_STATE[expense.state].label}</DashboardBadge>
              {[decisionWords(expense), expense.decision && formatYardDateTime(expense.decision.at)].filter(Boolean).join(" · ")}
              {expense.clientRecord ? "From the client's card statements: read-only" : null}
            </div>
            {expense.decision?.reason ? <p className="mt-2 rounded-lg border-l-[3px] border-[#FFB900] bg-[#FFB900]/10 px-3 py-2 text-[14px] text-[#E4E4E7]">{expense.decision.reason}</p> : null}
          </div>
          <Facts
            items={[
              { label: "Date", value: formatYardDate(expense.day) },
              { label: "Who", value: <RecordLink href={expense.person.id && `/hr/employees/${expense.person.id}`}>{personCase(expense.person.name)}</RecordLink> },
              { label: "Category", value: expense.category && sentenceCase(expense.category) },
              { label: "Paid with", value: expense.paymentMethod && sentenceCase(expense.paymentMethod) },
              { label: "To be paid back", value: expense.reimbursable && "Yes" },
              { label: "Job", value: expense.workOrder && <RecordLink href={`/operations/work-orders/${expense.workOrder.id}`}>{expense.workOrder.code}</RecordLink> },
              { label: "Customer", value: expense.customer && <RecordLink href={`/crm/accounts/${expense.customer.id}`}>{nameCase(expense.customer.name)}</RecordLink> },
              { label: "Site", value: expense.location && <RecordLink href={`/crm/locations/${expense.location.id}`}>{nameCase(expense.location.name)}</RecordLink> },
              { label: "Sales activity", value: expense.salesActivity && <RecordLink href={`/crm/sales/${expense.salesActivity.id}`}>{expense.salesActivity.subject || expense.salesActivity.activityCode}</RecordLink> },
              { label: "Who was there", value: expense.attendees?.map((one) => personCase(one.label)).join(", ") },
              { label: "Card statement", value: expense.statement?.from && (expense.statement.to ? rangeText({ from: expense.statement.from, to: expense.statement.to }) : `From ${formatYardDate(expense.statement.from)}`) },
              { label: "Statement form", value: expense.statement?.form },
              { label: "Expense number", value: expense.clientRecord && expense.code },
              { label: "Notes", value: expense.notes && <span className="whitespace-pre-wrap">{expense.notes}</span> },
            ]}
          />
          <section aria-label="Receipt" className="space-y-2">
            <Receipt expense={expense} />
            {expense.receiptUrl && expense.receiptCapturedAt ? (
              <p className="font-sans text-[13px] text-[#A1A1AA]">
                Added {formatYardDateTime(expense.receiptCapturedAt)}
                {expense.receiptLat != null && expense.receiptLng != null ? (
                  <>
                    {" · "}
                    <MapLink lat={expense.receiptLat} lng={expense.receiptLng}>
                      Where
                    </MapLink>
                  </>
                ) : null}
              </p>
            ) : null}
          </section>
          {expense.clientRecord || (history.busy && !history.data) ? null : <HistoryTimeline history={history.data} recorded={[]} onRetry={history.reload} />}
        </div>
      )}
      {dialog === "edit" && expense ? <ExpenseForm expense={expense} onClose={() => setDialog(null)} onSaved={changed} /> : null}
      {dialog === "return" ? (
        <ReasonDialog
          title="Send this expense back"
          label="What must be fixed?"
          hint="The person sees this on the expense and can change it and hand it in again."
          confirm="Send back"
          busy={busy}
          onClose={() => setDialog(null)}
          onSend={(reason) => void decide(() => crmApi.returnExpense(id, reason), "Expense sent back")}
        />
      ) : null}
    </DashboardDrawer>
  );
}
