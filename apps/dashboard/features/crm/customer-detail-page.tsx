"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardToolbarButton, nameCase, type DashboardBadgeVariant, type DashboardMenuItem } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi, type CrmCustomerOverview } from "@/lib/crm-api";
import { parseAddress } from "@/lib/crm-ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { EmptyLine, RecordHeader, RecordLink, RecordMenu, RecordNeighbors, money } from "@/features/records/record-parts";
import { AccountHistory } from "@/features/records/history-timeline";
import { MissingParts } from "@/features/records/missing-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import { RecordSkeleton } from "@/features/loading/skeletons";
import {
  ActivityTab,
  AttentionPanel,
  BillingTab,
  EquipmentTab,
  FormsTab,
  JobsTab,
  OverviewTab,
  PeopleTab,
  RulesTab,
  accountOwner,
  balanceText,
} from "./customer-tabs";
import { QuotesTab } from "./customer-quotes";
import { useCustomerNetSuite } from "./customer-netsuite";
import { useCrmDialogs } from "./use-crm-dialogs";

const STATUS: Record<string, { label: string; variant: DashboardBadgeVariant }> = {
  ACTIVE: { label: "Active", variant: "success" },
  INACTIVE: { label: "Inactive", variant: "neutral" },
  NEEDS_REVIEW: { label: "Needs review", variant: "warning" },
  ARCHIVED: { label: "Archived", variant: "neutral" },
};

const NETSUITE_CUSTOMER_URL =
  process.env.NEXT_PUBLIC_NETSUITE_CUSTOMER_URL?.trim() || "https://system.netsuite.com/app/common/entity/custjob.nl?id=";

/** Previous / Next opens another customer in the same place: a new key starts it clean, on its own address. */
export function CustomerDetailPage({ customerId }: { customerId: string }) {
  return <CustomerPage key={customerId} customerId={customerId} />;
}

function CustomerPage({ customerId }: { customerId: string }) {
  const router = useRouter();
  const canManage = useCanManage();
  const [tab, setTab] = useRecordTab();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [customer, setCustomer] = React.useState<CrmCustomerOverview | null>(null);
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  const [version, setVersion] = React.useState(0);

  useSetHeaderBreadcrumb(customer ? `Accounts / Customers / ${customer.name}` : "Accounts / Customers / Detail");

  const reload = () => {
    setError(null);
    setVersion((v) => v + 1);
  };
  const netsuite = useCustomerNetSuite(reload);

  // A reload keeps the page (and the open tab) on screen until the new data is in.
  React.useEffect(() => {
    let live = true;
    crmApi
      .getCustomerOverview(customerId)
      .then((res) => live && setCustomer(res.data))
      .catch((err: unknown) => {
        if (!live) return;
        toastApiError(err);
        setError({
          message: err instanceof Error ? err.message : "Failed to load this customer",
          missing: err instanceof ApiError && err.status === 404,
        });
      });
    return () => {
      live = false;
    };
  }, [customerId, version]);

  if (!customer) {
    return (
      <OpsDetailStateGate
        loading={!error}
        skeleton={<RecordSkeleton what="the customer" facts={5} tabs={10} />}
        error={error?.message}
        errorTitle={error?.missing ? "Customer not found" : undefined}
        backHref={error?.missing ? listBackHref("/crm/accounts") : undefined}
        onRetry={error?.missing ? undefined : reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }

  const { counts, neighbors, lastJob } = customer;
  const figures = customer.receivable?.figures;
  const archived = customer.status === "ARCHIVED";

  const archive = async () => {
    const ok = await askConfirm({
      title: "Archive customer",
      description: "Archive this customer? They will be removed from active lists.",
      confirmLabel: "Archive",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.archiveCustomer(customerId);
      toastSuccess("Customer archived");
      router.push("/crm/accounts");
    } catch (err) {
      toastApiError(err);
    }
  };
  const duplicate = async () => {
    try {
      const res = await crmApi.duplicateCustomer(customerId);
      toastSuccess("Customer duplicated");
      router.push(`/crm/accounts/${res.data.id}`);
    } catch (err) {
      toastApiError(err);
    }
  };

  const go = (id: string, label: string, href: string): DashboardMenuItem => ({ id, label, onSelect: () => router.push(href) });
  const newJob = go("job", "New work order", `/operations/work-orders/new?customerId=${customerId}`);
  const newQuote = go("quote", "New quote", `/crm/quotes/new?customer=${encodeURIComponent(customer.name)}&customerId=${customerId}`);
  // Only managers may create a work order (the API refuses others).
  const main = archived ? null : canManage ? newJob : newQuote;
  const menu = [
    go("edit", "Edit customer", `/crm/accounts/${customerId}/edit`),
    ...(main === newQuote ? [] : [newQuote]),
    go("activity", "Log activity", `/crm/sales/new?customerId=${customerId}`),
    go("contact", "Add contact", `/crm/contacts/new?customerId=${customerId}`),
    go("site", "Add site", `/crm/locations/new?customerId=${customerId}`),
    go("price", "Add price", `/crm/pricing-rules/new?customerId=${customerId}`),
    ...(canManage
      ? [
          go("requirement", "Add requirement", `/crm/requirements/new?customerId=${customerId}`),
          go("form-rule", "Add required form", `/crm/form-rules?rule=new&customerId=${customerId}`),
          go("route-rule", "Add route rule", `/crm/route-rules/new?customerId=${customerId}`),
        ]
      : []),
    go("document", "Add document", `/crm/accounts/${customerId}/edit`),
    go("add-expense", "Add expense", `/operations/expenses?customer=${customerId}&period=all&new=1`),
    ...(counts.expenses ? [go("expenses", `Expenses (${counts.expenses.toLocaleString("en-US")})`, `/operations/expenses?customer=${customerId}&period=all`)] : []),
    go("cards", "Card reconciliation", `/crm/accounts/${customerId}/card-reconciliation`),
    { id: "duplicate", label: "Duplicate customer", onSelect: () => void duplicate() },
    ...(archived ? [] : netsuite.items(customer)),
    ...(customer.netsuiteId
      ? [
          {
            id: "netsuite",
            label: "View in NetSuite",
            onSelect: () => window.open(`${NETSUITE_CUSTOMER_URL}${encodeURIComponent(customer.netsuiteId!)}`, "_blank", "noopener,noreferrer"),
          },
        ]
      : []),
    ...(customer.email ? [{ id: "email", label: "Email", onSelect: () => window.location.assign(`mailto:${customer.email}`) }] : []),
    { id: "print", label: "Print this page", onSelect: () => window.print() },
    ...(canManage && !archived && !customer.imported ? [{ id: "archive", label: "Archive customer", destructive: true, onSelect: () => void archive() }] : []),
  ];
  const openNeighbor = (id: string | null) => {
    if (id) router.push(`/crm/accounts/${id}${tab ? `?tab=${encodeURIComponent(tab)}` : ""}`);
  };
  // A clock-in radius and the account's own note are one line each in their tabs.
  const rules = counts.pricingRules + counts.formRules + counts.routeRules + counts.requirements + (customer.clockInRadius ? 1 : 0);
  const activity = counts.activities + counts.tasks + (customer.documents?.length ?? 0) + (customer.accountNotes?.trim() ? 1 : 0);
  const { city, state } = parseAddress(customer.billingAddress);

  return (
    <OpsDetailStateGate>
      <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
        <RecordHeader
          title={nameCase(customer.name)}
          code={`Customer · ${customer.code}`}
          neighbors={
            <RecordNeighbors
              what="customer"
              position={archived ? undefined : neighbors.position}
              total={neighbors.total}
              onPrevious={neighbors.prevId ? () => openNeighbor(neighbors.prevId) : null}
              onNext={neighbors.nextId ? () => openNeighbor(neighbors.nextId) : null}
            />
          }
          status={STATUS[customer.status] ?? { label: customer.status.replace(/_/g, " "), variant: "warning" }}
          clientRecord={customer.imported ? "From the client's records; its details can be edited" : false}
          facts={[
            { label: "City", value: [city, state].filter(Boolean).join(", ") },
            { label: "Account owner", value: accountOwner(customer) },
            { label: "Terms", value: customer.paymentTerms },
            {
              label: "Open balance",
              value: figures ? (
                <>
                  {balanceText(figures.balance)}
                  {figures.overdue > 0 ? <span className="block text-[13px] text-[#FFB900]">{money(figures.overdue)} overdue</span> : null}
                </>
              ) : null,
            },
            {
              label: "Last job",
              value: lastJob ? (
                <>
                  <RecordLink href={`/operations/work-orders/${lastJob.id}`}>{lastJob.code}</RecordLink>
                  <span className="block text-[13px] text-[#A1A1AA]">{formatYardDate(lastJob.serviceDate)}</span>
                </>
              ) : null,
            },
          ]}
          actions={
            <>
              <RecordMenu items={menu} />
              {main ? (
                <DashboardToolbarButton variant="primary" onClick={main.onSelect}>
                  {main.label}
                </DashboardToolbarButton>
              ) : null}
            </>
          }
        />

        {archived ? <EmptyLine>Archived: this customer is off the active lists</EmptyLine> : null}
        <AttentionPanel customer={customer} openTab={setTab} />

        <MissingParts of={customer} onRetry={reload} />
        <RecordTabs
          label={`Customer ${customer.name}`}
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "overview", label: "Overview", render: () => <OverviewTab customer={customer} openTab={setTab} /> },
            {
              id: "jobs",
              label: "Jobs",
              count: counts.jobs,
              empty: !counts.jobs && {
                icon: "lightning",
                title: "No jobs yet",
                why: customer.imported ? "The client's records have no work order for this customer." : null,
                later: "Work orders for this customer show here, newest first.",
                action: canManage && !archived && { label: newJob.label, onClick: newJob.onSelect },
              },
              render: () => <JobsTab of={{ customerId }} title="Jobs" openJobs={counts.openJobs} />,
            },
            {
              id: "forms",
              label: "Safety forms",
              count: counts.forms,
              empty: !counts.forms && {
                icon: "clipboard",
                title: "No safety forms for this customer",
                why: counts.jobs ? "None of this customer's jobs has a JSA or a permit on file." : "This customer has no jobs yet.",
                later: archived ? null : "JSAs and permits filed on this customer's jobs show here.",
              },
              render: () => <FormsTab of={{ customerId }} />,
            },
            {
              id: "quotes",
              label: "Quotes",
              count: counts.quotes,
              empty: !counts.quotes && {
                title: "No quotes yet",
                why: customer.imported ? "The client's records have no quote for this customer." : null,
                later: "Quotes show here with their amount, status and the job they became.",
                action: !archived && { label: newQuote.label, onClick: newQuote.onSelect },
              },
              render: () => <QuotesTab customer={customer} />,
            },
            {
              id: "billing",
              label: "Billing",
              count: counts.tickets,
              empty: !counts.tickets &&
                !customer.billed.length &&
                !customer.receivable && {
                  icon: "chart",
                  title: "Nothing billed to this customer",
                  why: customer.imported ? "The client's files have no sales ticket for it, and it is not on their NetSuite balance list." : null,
                  later: "What was billed by year, each sales ticket and what they owe show here.",
                },
              render: () => <BillingTab customer={customer} />,
            },
            {
              id: "people",
              label: "Contacts & sites",
              count: counts.contacts + counts.locations,
              empty: !(counts.contacts + counts.locations) && {
                icon: "activity",
                title: "No contacts or sites yet",
                later: "The people to call and the places you work at for this customer show here.",
                action: { label: "Add contact", href: `/crm/contacts/new?customerId=${customerId}` },
                link: { label: "Add site", href: `/crm/locations/new?customerId=${customerId}` },
              },
              render: () => <PeopleTab customer={customer} onChanged={reload} />,
            },
            {
              id: "equipment",
              label: "Equipment",
              count: counts.equipment,
              empty: !counts.equipment && {
                title: "No equipment of their own on file",
                later: "Equipment this customer owns and you inspect for them shows here.",
                link: { label: "All customer-owned equipment", href: "/fleet/customer-owned-equipment" },
              },
              render: () => <EquipmentTab customer={customer} />,
            },
            {
              id: "rules",
              label: "Rules",
              count: rules,
              empty: !rules && {
                icon: "clipboard",
                title: "No special rules",
                why: "The standard prices, forms and clock-in rules apply to this customer.",
                later: "Agreed prices, required forms, route rules and requirements show here.",
                action: { label: "Add price", href: `/crm/pricing-rules/new?customerId=${customerId}` },
                link: canManage ? { label: "Add requirement", href: `/crm/requirements/new?customerId=${customerId}` } : undefined,
              },
              render: () => <RulesTab customer={customer} onChanged={reload} />,
            },
            {
              id: "activity",
              label: "Activity",
              count: activity,
              empty: !activity && {
                icon: "activity",
                title: "No activity yet",
                later: "Calls, visits, tasks, documents and notes about this customer show here.",
                action: { label: "Log activity", href: `/crm/sales/new?customerId=${customerId}` },
              },
              render: () => <ActivityTab customer={customer} onChanged={reload} />,
            },
            {
              id: "history",
              label: "History",
              count: counts.history,
              render: () => <AccountHistory type="CUSTOMER" id={customerId} count={counts.history} />,
            },
          ]}
        />
      </div>
      {dialogs}
      {netsuite.dialogs}
    </OpsDetailStateGate>
  );
}
