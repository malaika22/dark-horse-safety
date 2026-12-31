"use client";

import * as React from "react";
import {
  DashboardDataTable,
  DashboardDrawer,
  DashboardListToolbar,
  DashboardPagination,
  DashboardSearchInput,
  DashboardSelectField,
  DashboardTextField,
  DashboardToggle,
  DashboardToolbarButton,
  nameCase,
  sentenceCase,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { crmApi, type CrmFormRule, type CrmFormRuleBody, type CrmFormRuleOptions, type CrmFormRuleTest } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useCrmList } from "@/lib/use-crm-list";
import { pushUrl, useDebouncedValue, useUrlParams, useUrlReady, useUrlSearch, useUrlValue } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";
import { RecordSelect } from "@/features/records/record-list";
import { RecordLink } from "@/features/records/record-parts";
import { useIsAdmin } from "@/features/settings/settings-frame";
import { FieldsSkeleton, ListSkeleton } from "@/features/loading/skeletons";
import { CrmListLoadGate } from "./crm-list-skeleton";
import { CrmEmptyListState, CrmListEmptyState } from "./crm-states";
import { useCrmDialogs } from "./use-crm-dialogs";
import { useCustomerOptions, withoutPlaceholderCustomer } from "./use-customer-options";

const URL_DEFAULTS = { customerId: "", jobType: "", on: "", page: "1", pageSize: "25" };
/** In the panel "all" is picked, never assumed: an empty choice stays empty. */
const ALL = "ALL";

const STAGES = [
  { value: "BEFORE_WORK", label: "Before work" },
  { value: "BEFORE_CLOSEOUT", label: "Before closeout" },
] as const;

export const ruleStage = (stage: CrmFormRule["stage"]) => (stage === "BEFORE_WORK" ? "Before work" : "Before closeout");
export const ruleFormName = (rule: CrmFormRule) => sentenceCase(rule.formName ?? "") || "No form chosen";

const listFormRules = (params?: Parameters<typeof crmApi.listFormRules>[0]) => crmApi.listFormRules(params);
const same = (rule: CrmFormRule) => rule;

/** CRM → Required Forms: the one place that says which forms a job needs. */
export function FormRulesPage() {
  const canManage = useCanManage();
  const ready = useUrlReady();
  const [query, setQuery] = useUrlSearch();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const open = useUrlValue("rule");
  const q = useDebouncedValue(query);
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const [saving, setSaving] = React.useState<string | null>(null);
  const [options, setOptions] = React.useState<CrmFormRuleOptions | null>(null);
  const [testing, setTesting] = React.useState(false);
  const { options: allCustomers } = useCustomerOptions();
  const customers = React.useMemo(() => withoutPlaceholderCustomer(allCustomers), [allCustomers]);

  React.useEffect(() => {
    let alive = true;
    crmApi
      .formRuleOptions()
      .then((res) => alive && setOptions(res.data))
      .catch((err) => alive && toastApiError(err));
    return () => {
      alive = false;
    };
  }, []);

  const { rows, total, loading, initialLoading, error, reload } = useCrmList({
    list: listFormRules,
    mapRow: same,
    q,
    page,
    pageSize,
    sort: "customer",
    direction: "asc",
    extraParams: { customerId: url.customerId || undefined, jobType: url.jobType || undefined, on: url.on || undefined },
    enabled: ready,
  });

  const filter = (patch: Partial<typeof URL_DEFAULTS>) => setUrl({ ...patch, page: "1" });
  const filtered = Boolean(url.customerId || url.jobType || url.on);
  const close = () => pushUrl({ rule: "" });

  async function turn(rule: CrmFormRule, on: boolean) {
    setSaving(rule.id);
    try {
      await crmApi.updateFormRule(rule.id, { on });
      toastSuccess(on ? "Rule is on" : "Rule is off");
      reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setSaving(null);
    }
  }

  const columns: DashboardDataTableColumn<CrmFormRule>[] = [
    { id: "customer", header: "Applies to", className: "min-w-[140px]", cell: (rule) => (rule.customer ? nameCase(rule.customer.name) : "All customers") },
    { id: "jobType", header: "Job type", className: "min-w-[120px]", cell: (rule) => (rule.jobType ? sentenceCase(rule.jobType) : "All job types") },
    {
      id: "form",
      header: "Form",
      className: "min-w-[160px]",
      cell: (rule) => (
        <div>
          {ruleFormName(rule)}
          {rule.form?.live ? null : <div className="text-[12px] text-[#FFBBCA]">Technicians can&apos;t open this form</div>}
        </div>
      ),
    },
    { id: "stage", header: "Needed", className: "min-w-[120px]", cell: (rule) => ruleStage(rule.stage) },
    {
      id: "on",
      header: "On or off",
      className: "w-[110px]",
      cell: (rule) =>
        canManage ? (
          <DashboardToggle
            label={rule.on ? "On" : "Off"}
            checked={rule.on}
            onCheckedChange={(on) => {
              if (!saving) void turn(rule, on);
            }}
            className="w-auto border-0 bg-transparent p-0"
          />
        ) : rule.on ? (
          "On"
        ) : (
          "Off"
        ),
    },
  ];

  return (
    <CrmListLoadGate loading={loading} hasData={!initialLoading} error={error} onRetry={reload} skeleton={<ListSkeleton what="form rules" heading filters={3} cols={5} />}>
      <div className="space-y-5 overflow-x-hidden bg-shell p-5">
        <div className="max-w-3xl space-y-1 font-sans text-[13px] text-[#A1A1AA]">
          <p>A job a rule applies to does not complete by itself until the form is filed. The client&apos;s imported jobs are left as they are.</p>
          <p>
            <span className="text-[#E4E4E7]">Before work:</span> the form is due before the technician starts. <StartCheck />
          </p>
          <p>
            <span className="text-[#E4E4E7]">Before closeout:</span> the form is due before the closeout is sent.
          </p>
        </div>

        <DashboardListToolbar
          search={
            <DashboardSearchInput
              placeholder="Search customer, job type or form"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                if (page !== 1) setUrl({ page: "1" });
              }}
            />
          }
          filters={
            <>
              <RecordSelect label="Customer" value={url.customerId} onChange={(customerId) => filter({ customerId })} options={[{ value: "", label: "Any customer" }, ...customers]} />
              <RecordSelect
                label="Job type"
                value={url.jobType}
                onChange={(jobType) => filter({ jobType })}
                options={[{ value: "", label: "Any job type" }, ...(options?.jobTypes ?? []).map((type) => ({ value: type, label: sentenceCase(type) }))]}
              />
              <RecordSelect
                label="On or off"
                value={url.on}
                onChange={(on) => filter({ on })}
                options={[
                  { value: "", label: "On and off" },
                  { value: "yes", label: "On" },
                  { value: "no", label: "Off" },
                ]}
              />
            </>
          }
          actions={<DashboardToolbarButton onClick={() => setTesting(true)}>Test it</DashboardToolbarButton>}
        />

        <DashboardDataTable
          columns={columns}
          rows={rows}
          getRowId={(rule) => rule.id}
          onRowClick={canManage ? (rule) => pushUrl({ rule: rule.id }) : undefined}
          rowHref={canManage ? (rule) => `/crm/form-rules?rule=${rule.id}` : undefined}
          emptyMessage={
            q || filtered ? (
              <CrmListEmptyState query={q} filtersActive={filtered} onClearFilters={() => filter({ customerId: "", jobType: "", on: "" })} onClearSearch={() => setQuery("")} />
            ) : (
              <CrmEmptyListState
                title="No rules yet"
                description="No form is required on any job."
                createLabel="Add a rule"
                onCreate={canManage ? () => pushUrl({ rule: "new" }) : undefined}
                className="border-0 bg-transparent px-2 py-4"
              />
            )
          }
        />

        <DashboardPagination
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={(next) => setUrl({ page: String(next) })}
          onPageSizeChange={(size) => filter({ pageSize: String(size) })}
        />

        {testing ? <TestPanel customers={customers} jobTypes={options?.jobTypes ?? []} onClose={() => setTesting(false)} /> : null}
        {open && canManage ? (
          <RulePanel
            key={open}
            id={open === "new" ? null : open}
            customerId={url.customerId}
            customers={customers}
            options={options}
            onClose={close}
            onSaved={() => {
              close();
              reload();
            }}
          />
        ) : null}
      </div>
    </CrmListLoadGate>
  );
}

/** What a missing before-work form does on the phone; an admin decides. */
function StartCheck() {
  const isAdmin = useIsAdmin();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [on, setOn] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    crmApi
      .formStartCheck()
      .then((res) => alive && setOn(res.data.on))
      .catch((err) => alive && toastApiError(err));
    return () => {
      alive = false;
    };
  }, []);

  async function change() {
    const next = !on;
    const sure =
      !next ||
      (await askConfirm({
        title: "Refuse to start without these forms?",
        description: "Technicians can't start a job, or clock in on it, until its before-work forms are sent. A clock-in made without signal is still kept.",
        confirmLabel: "Refuse to start",
      }));
    if (!sure) return;
    setBusy(true);
    try {
      setOn((await crmApi.setFormStartCheck(next)).data.on);
      toastSuccess(next ? "Work can't start without these forms" : "A missing form only warns");
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (on === null) return null;
  return (
    <>
      {on ? "Without it the technician can't start the job or clock in on it." : "The phone warns, and the job can still start without it."}
      {isAdmin ? (
        <>
          {" "}
          <button type="button" disabled={busy} onClick={() => void change()} className="text-[#E4E4E7] underline underline-offset-2">
            {on ? "Only warn" : "Refuse to start instead"}
          </button>
        </>
      ) : null}
      {dialogs}
    </>
  );
}

/** "Test it": the API answers with the same rules the phone gets. */
function TestPanel({ customers, jobTypes, onClose }: { customers: Array<{ value: string; label: string }>; jobTypes: string[]; onClose: () => void }) {
  const canManage = useCanManage();
  const [customerId, setCustomerId] = React.useState("");
  const [jobType, setJobType] = React.useState("");
  const [workOrder, setWorkOrder] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<CrmFormRuleTest | null>(null);
  const byNumber = Boolean(workOrder.trim());

  async function test(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      setResult((await crmApi.testFormRules(byNumber ? { workOrder: workOrder.trim() } : { customerId: customerId || undefined, jobType: jobType || undefined })).data);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }
  const change = (set: (value: string) => void) => (event: { target: { value: string } }) => {
    set(event.target.value);
    setResult(null);
  };

  return (
    <DashboardDrawer open onClose={onClose} title="Test the rules">
      <form onSubmit={(event) => void test(event)} className="space-y-4">
        <DashboardSelectField
          label="Customer"
          value={customerId}
          disabled={byNumber}
          options={[{ value: "", label: "Any other customer" }, ...customers]}
          onChange={change(setCustomerId)}
        />
        <DashboardSelectField
          label="Job type"
          value={jobType}
          disabled={byNumber}
          options={[{ value: "", label: "Any other job type" }, ...jobTypes.map((type) => ({ value: type, label: sentenceCase(type) }))]}
          onChange={change(setJobType)}
        />
        <DashboardTextField label="Or a work order number" value={workOrder} onChange={change(setWorkOrder)} />
        <DashboardToolbarButton type="submit" variant="primary" disabled={busy}>
          {busy ? "Checking…" : "Show the forms"}
        </DashboardToolbarButton>
      </form>
      {result ? (
        <div role="status" className="mt-5 space-y-3 font-sans text-[14px] leading-5 text-[#E4E4E7]">
          {result.job ? (
            <p className="text-[13px] text-[#A1A1AA]">
              <RecordLink href={`/operations/work-orders/${result.job.id}?tab=forms`}>{result.job.code}</RecordLink> · {nameCase(result.job.customer)}
              {result.job.jobType ? ` · ${sentenceCase(result.job.jobType)}` : null}
            </p>
          ) : null}
          {result.forms.length ? (
            <ul className="space-y-3">
              {result.forms.map((form) => (
                <li key={form.formId ?? form.name}>
                  {sentenceCase(form.name)}
                  <span className="block text-[13px] text-[#A1A1AA]">{ruleStage(form.stage)}</span>
                  {form.rules.map((rule) => (
                    <span key={rule.id} className="block text-[13px] text-[#A1A1AA]">
                      Rule:{" "}
                      <RecordLink href={canManage ? `/crm/form-rules?rule=${rule.id}` : null} onClick={onClose}>
                        {rule.customer ? nameCase(rule.customer) : "All customers"}, {rule.jobType ? sentenceCase(rule.jobType) : "all job types"}
                      </RecordLink>
                    </span>
                  ))}
                  {form.rules.length ? null : <span className="block text-[13px] text-[#A1A1AA]">Added to this job only</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p>{result.job?.imported ? "This is one of the client's imported jobs. No rule asks for a form on it." : "No form is required."}</p>
          )}
        </div>
      ) : null}
    </DashboardDrawer>
  );
}

type Draft = { customer: string; jobType: string; formId: string; stage: string; on: boolean };

function RulePanel({
  id,
  customerId,
  customers,
  options,
  onClose,
  onSaved,
}: {
  /** Null: a new rule. */
  id: string | null;
  /** The customer the list is filtered on (?customerId=), chosen for a new rule. */
  customerId: string;
  customers: Array<{ value: string; label: string }>;
  options: CrmFormRuleOptions | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { askConfirm, dialogs } = useCrmDialogs();
  const [rule, setRule] = React.useState<CrmFormRule | null>(null);
  const [draft, setDraft] = React.useState<Draft | null>(id ? null : { customer: customerId, jobType: "", formId: "", stage: "", on: true });
  const [missing, setMissing] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!id) return;
    let alive = true;
    crmApi
      .getFormRule(id)
      .then(({ data }) => {
        if (!alive) return;
        setRule(data);
        setDraft({ customer: data.customer?.id ?? ALL, jobType: data.jobType ?? ALL, formId: data.form?.id ?? "", stage: data.stage, on: data.on });
      })
      .catch(() => alive && setMissing(true));
    return () => {
      alive = false;
    };
  }, [id]);

  const set = (patch: Partial<Draft>) => setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  const complete = draft && draft.customer && draft.jobType && draft.formId && draft.stage;

  // What the rule already names stays in the list, also when it is archived or no longer published.
  const customerOptions = withOption(customers, rule?.customer && { value: rule.customer.id, label: rule.customer.name });
  const typeOptions = withOption(
    (options?.jobTypes ?? []).map((type) => ({ value: type, label: sentenceCase(type) })),
    rule?.jobType && { value: rule.jobType, label: sentenceCase(rule.jobType) },
  );
  const formOptions = withOption(
    (options?.forms ?? []).map((form) => ({ value: form.id, label: sentenceCase(form.title) })),
    rule?.form && { value: rule.form.id, label: `${sentenceCase(rule.form.title)}${rule.form.live ? "" : " (not published)"}` },
  );

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await action();
      toastSuccess(done);
      onSaved();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  function save() {
    if (!draft || !complete) return;
    const body: CrmFormRuleBody = {
      customerId: draft.customer === ALL ? null : draft.customer,
      jobType: draft.jobType === ALL ? null : draft.jobType,
      formId: draft.formId,
      stage: draft.stage as CrmFormRule["stage"],
      on: draft.on,
    };
    void run(() => (id ? crmApi.updateFormRule(id, body) : crmApi.createFormRule(body)), id ? "Rule saved" : "Rule added");
  }

  async function remove() {
    if (!id) return;
    const sure = await askConfirm({
      title: "Delete this rule?",
      description: "Jobs stop needing this form. To stop it for a while, turn the rule off instead.",
      confirmLabel: "Delete rule",
      destructive: true,
    });
    if (sure) await run(() => crmApi.archiveFormRule(id), "Rule deleted");
  }

  return (
    <>
      <DashboardDrawer
        open
        onClose={onClose}
        title={id ? "Required form" : "Add a rule"}
        footer={
          draft ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {id ? (
                <DashboardToolbarButton disabled={busy} onClick={() => void remove()}>
                  Delete rule
                </DashboardToolbarButton>
              ) : (
                <span />
              )}
              <DashboardToolbarButton variant="primary" disabled={busy || !complete} onClick={save}>
                {busy ? "Saving…" : "Save"}
              </DashboardToolbarButton>
            </div>
          ) : null
        }
      >
        {missing ? (
          <p className="font-sans text-[13px] text-[#A1A1AA]">This rule does not exist any more.</p>
        ) : !draft ? (
          <FieldsSkeleton what="the rule" fields={5} columns={1} />
        ) : (
          <div className="space-y-4">
            <DashboardSelectField
              label="Customer"
              placeholder="Choose…"
              value={draft.customer}
              options={[{ value: ALL, label: "All customers" }, ...customerOptions]}
              onChange={(event) => set({ customer: event.target.value })}
            />
            <DashboardSelectField
              label="Job type"
              placeholder="Choose…"
              value={draft.jobType}
              options={[{ value: ALL, label: "All job types" }, ...typeOptions]}
              onChange={(event) => set({ jobType: event.target.value })}
            />
            <DashboardSelectField
              label="Form"
              placeholder="Choose…"
              loading={!options}
              emptyMessage="No form is published yet"
              hint={options && !options.forms.length ? "No form is on the technicians' phones yet. An admin publishes one in Safety → Form templates. Archived forms can't be required." : null}
              value={draft.formId}
              options={formOptions}
              onChange={(event) => set({ formId: event.target.value })}
            />
            <DashboardSelectField
              label="Needed"
              placeholder="Choose…"
              value={draft.stage}
              options={[...STAGES]}
              onChange={(event) => set({ stage: event.target.value })}
            />
            <DashboardToggle label={draft.on ? "On" : "Off"} checked={draft.on} onCheckedChange={(on) => set({ on })} />
          </div>
        )}
      </DashboardDrawer>
      {dialogs}
    </>
  );
}

type Option = { value: string; label: string };
const withOption = (options: Option[], own: Option | "" | null | undefined) => (own && !options.some((option) => option.value === own.value) ? [own, ...options] : options);
