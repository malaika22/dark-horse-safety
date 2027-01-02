"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardDataTable,
  DashboardDateRange,
  DashboardPagination,
  DashboardPanel,
  DashboardSearchInput,
  DashboardToolbarButton,
  cn,
  nameCase,
  personCase,
  sentenceCase,
  useConfirm,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import {
  safetyApi,
  type PhoneProblem,
  type SafetyFormDetail,
  type SafetyFormSubmissionRow,
} from "@/lib/safety-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";
import { pushUrl, useDebouncedValue, useUrlParams, useUrlValue } from "@/lib/use-url-search";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { formText, versionName } from "@/features/forms/form-text";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { HistoryTimeline } from "@/features/records/history-timeline";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordHeader, RecordLink, RecordMenu } from "@/features/records/record-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import { useIsAdmin } from "@/features/settings/settings-frame";
import { RecordSkeleton, TableSkeleton } from "@/features/loading/skeletons";
import { FormEditor, MissingDialog, publishWords } from "./form-editor";
import { FormReader } from "./form-reader";
import { askedQuestions, formStatus } from "./safety-form-questions";
import { FormSettings, FormVersions, WhereRequired, useDeleteDraft } from "./safety-form-tabs";

const typeLabel = (type: string | null) => (type ? sentenceCase(type.replace(/_/g, " ")) : "Not recorded");

const SUBMISSION_DEFAULTS = { q: "", type: "", version: "", from: "", to: "", dir: "desc", page: "1", size: "25" };

/** The form's submissions (newest first), each opening in the viewer. `client`: an old form of the client, which has kinds and no versions. */
function FormSubmissions({ formId, client }: { formId: string; client?: boolean }) {
  const router = useRouter();
  const [params, setParams] = useUrlParams(SUBMISSION_DEFAULTS);
  const q = useDebouncedValue(params.q);
  const [rows, setRows] = React.useState<SafetyFormSubmissionRow[] | null>(null);
  const [total, setTotal] = React.useState(0);
  const [counts, setCounts] = React.useState<Array<{ type: string; count: number }>>([]);
  const [error, setError] = React.useState<string | null>(null);
  const request = React.useRef(0);
  const page = Number(params.page) || 1;
  const pageSize = Number(params.size) || 25;

  React.useEffect(() => {
    const mine = ++request.current;
    safetyApi
      .listFormSubmissions(formId, { q: q || undefined, type: params.type || undefined, version: params.version || undefined, from: params.from || undefined, to: params.to || undefined, dir: params.dir, page, pageSize })
      .then((res) => {
        if (mine !== request.current) return;
        setError(null);
        setRows(res.data.items);
        setTotal(res.data.total);
        setCounts(res.data.typeCounts);
      })
      .catch((err: unknown) => {
        if (mine === request.current) setError(err instanceof Error ? err.message : "Could not load the filed forms");
      });
  }, [formId, q, params.type, params.version, params.from, params.to, params.dir, page, pageSize]);

  const href = (row: SafetyFormSubmissionRow) => `/forms/${row.id}`;
  const columns: DashboardDataTableColumn<SafetyFormSubmissionRow>[] = [
    { id: "number", header: "Number", cell: (row) => <span className="text-[#E4E4E7]">{row.submissionNumber ?? row.code}</span> },
    client
      ? { id: "type", header: "Form", cell: (row) => typeLabel(row.type) }
      : { id: "version", header: "Version", cell: (row) => (row.version ? versionName(row.version) : "Not recorded") },
    {
      id: "wo",
      header: "Work order",
      cell: (row) =>
        row.workOrderId ? (
          <Link href={`/operations/work-orders/${row.workOrderId}`} className="page-link">{row.workOrderCode}</Link>
        ) : (row.workOrderCode ?? ""),
    },
    { id: "tech", header: "Technician", cell: (row) => (row.submittedByName ? personCase(row.submittedByName) : "Not recorded") },
    { id: "location", header: "Location", wrap: true, cell: (row) => (row.locationLabel ? nameCase(row.locationLabel) : "Not recorded") },
    {
      id: "date",
      header: (
        <button type="button" onClick={() => setParams({ dir: params.dir === "desc" ? "asc" : "desc", page: "1" })} className="uppercase readable:normal-case">
          Date {params.dir === "desc" ? "↓" : "↑"}
        </button>
      ),
      cell: (row) => formatYardDate(row.submittedAt),
    },
  ];
  const filtered = Boolean(params.q || params.type || params.version || params.from || params.to);
  const all = counts.reduce((sum, c) => sum + c.count, 0);
  const chip = (active: boolean) =>
    cn(
      "rounded-full border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase readable:normal-case",
      active ? "border-[#3B82F6] text-[#E4E4E7]" : "border-[#27272A] text-[#A1A1AA] hover:text-[#E4E4E7]",
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={chip(!params.type && !params.version)} onClick={() => setParams({ type: "", version: "", page: "1" })}>
          All · {all.toLocaleString("en-US")}
        </button>
        {params.version ? (
          <button type="button" className={chip(true)} onClick={() => setParams({ version: "", page: "1" })}>
            Only {versionName(params.version).toLowerCase()}
          </button>
        ) : null}
        {(client ? counts : []).map((c) => (
          <button key={c.type} type="button" className={chip(params.type === c.type)} onClick={() => setParams({ type: c.type, page: "1" })}>
            {typeLabel(c.type)} · {c.count.toLocaleString("en-US")}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          placeholder="Search number, work order, technician, customer, location"
          value={params.q}
          onChange={(e) => setParams({ q: e.target.value, page: "1" })}
          containerClassName="min-w-[220px]"
        />
        <DashboardDateRange label="Submitted" from={params.from} to={params.to} onChange={(range) => setParams({ ...range, page: "1" })} className="h-8" />
      </div>
      {error ? (
        <p className="font-sans text-[13px] uppercase readable:normal-case text-[#E31C23]">{error}</p>
      ) : rows === null ? (
        <TableSkeleton what="filed forms" cols={columns.length} records={false} />
      ) : (
        <>
          <DashboardDataTable
            columns={columns}
            rows={rows}
            getRowId={(row) => row.id}
            rowHref={href}
            onRowClick={(row) => router.push(href(row))}
            emptyMessage={filtered ? "No forms match these filters" : "No forms filed yet"}
          />
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(next) => setParams({ page: String(next) })}
            onPageSizeChange={(size) => setParams({ size: String(size) })}
          />
        </>
      )}
    </div>
  );
}

/** Who published it or took it off the phones, and when. */
function FormHistory({ form }: { form: SafetyFormDetail }) {
  const { data, error, busy, reload } = useRecordData(`${form.id}|${form.updatedAt}`, () => safetyApi.formHistory(form.id));
  if (!data && busy) return <RecordLoad what="the history" error={null} onRetry={reload} />;
  return <HistoryTimeline history={error ? null : data} recorded={[{ id: "created", at: form.createdAt, label: "Form added" }]} onRetry={reload} />;
}

/** What needs the form, so that it can't come off the phones yet. */
function NeededBy({ of }: { of: NonNullable<SafetyFormDetail["neededBy"]> }) {
  return (
    <DashboardPanel className="space-y-2 p-4 font-sans text-[14px] leading-5 text-[#E4E4E7]">
      <p>This form is needed, so it stays on the phones for now.</p>
      {of.rules.length ? (
        <p>
          <span className="text-[#A1A1AA]">Required by {of.rules.length === 1 ? "a rule" : `${of.rules.length} rules`} (</span>
          <RecordLink href="/crm/form-rules">Required forms</RecordLink>
          <span className="text-[#A1A1AA]">):</span> {of.rules.map((rule) => nameCase(rule)).join("; ")}
        </p>
      ) : null}
      {of.jobs.length ? (
        <p>
          <span className="text-[#A1A1AA]">Not filed yet on {of.jobs.length === 1 ? "an open job" : `${of.jobs.length} open jobs`}:</span>{" "}
          {of.jobs.slice(0, 10).map((job, index) => (
            <React.Fragment key={job.id}>
              {index ? ", " : null}
              <RecordLink href={`/operations/work-orders/${job.id}`}>{job.code}</RecordLink>
            </React.Fragment>
          ))}
          {of.jobs.length > 10 ? ` and ${of.jobs.length - 10} more` : null}
        </p>
      ) : null}
    </DashboardPanel>
  );
}

/** One form for technicians: its questions as they get them, editing, publishing, the filed forms and the history. */
export function SafetyFormBuilderPage({ formId }: { formId: string }) {
  const router = useRouter();
  // The API refuses everyone else: managers change a draft; admins put it on the phones, change it there and take it off.
  const canManage = useCanManage();
  const isAdmin = useIsAdmin();
  const [tab, setTab] = useRecordTab();
  const [confirm, confirmDialog] = useConfirm();

  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<SafetyFormDetail | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [missing, setMissing] = React.useState<PhoneProblem[] | null>(null);
  const [start, setStart] = React.useState<PhoneProblem | null>(null);

  useSetHeaderBreadcrumb(form?.title ? `Safety & Comp. / Forms / ${form.title}` : "Safety & Comp. / Forms");
  useSetHeaderActions(null, [formId]);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setForm((await safetyApi.getForm(formId)).data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load form");
    } finally {
      setLoading(false);
    }
  }, [formId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function act(step: () => Promise<{ data: SafetyFormDetail }>, said: string) {
    setBusy(true);
    try {
      setForm((await step()).data);
      toastSuccess(said);
      return true;
    } catch (err) {
      toastApiError(err);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const edit = (at: PhoneProblem | null = null) => {
    setMissing(null);
    setStart(at);
    pushUrl({ edit: "1", tab: "" });
  };

  const leave = () => {
    setStart(null);
    pushUrl({ edit: "" });
  };

  async function publish() {
    if (!form) return;
    if (form.phoneCheck.length) return setMissing(form.phoneCheck);
    if (await confirm(publishWords(form), { confirmLabel: back ? "Put back on the phones" : "Publish" })) await act(() => safetyApi.publishForm(form.id), "It is on the phones now");
  }

  async function archive() {
    if (!form) return;
    if (
      !(await (live
        ? confirm(
            `Take “${formText(form.title)}” off the phones? Technicians can't open it any more, and one that is started but not sent can't be sent until it is back. Forms already filed stay as they are.`,
            { confirmLabel: "Take off the phones", destructive: true },
          )
        : confirm(`Archive the draft “${formText(form.title)}”? It keeps its questions, and you can publish it later.`, { confirmLabel: "Archive" })))
    )
      return;
    await act(() => safetyApi.archiveForm(form.id), live ? "It is off the phones now" : "The draft is archived");
  }

  const asked = askedQuestions(form?.sections ?? []);
  const client = Boolean(form?.clientHistory);
  const live = form?.status === "ACTIVE";
  const needed = form?.neededBy && (form.neededBy.rules.length || form.neededBy.jobs.length) ? form.neededBy : null;
  const back = form?.status === "ARCHIVED" && form.published;
  const mayChange = !client && (live ? isAdmin : canManage);
  const editing = useUrlValue("edit") === "1" && mayChange;
  const draft = useDeleteDraft(() => router.push("/safety/forms"));

  return (
    <OpsDetailStateGate loading={loading} skeleton={<RecordSkeleton what="the form" facts={4} tabs={3} left={[8]} right={[]} />} error={error} onRetry={() => void load()}>
      {form && editing ? (
        <div data-readable className="bg-shell p-3 !pt-0 sm:p-5">
          <FormEditor form={form} isAdmin={isAdmin} start={start} onSaved={setForm} onLeave={leave} />
        </div>
      ) : form ? (
        <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
          <RecordHeader
            title={formText(form.title)}
            code={form.code}
            status={client ? undefined : formStatus(form.status)}
            clientRecord={client}
            facts={
              client
                ? []
                : [
                    { label: "Questions", value: asked.length.toLocaleString("en-US") },
                    { label: "Required", value: asked.filter((field) => field.required).length.toLocaleString("en-US") },
                    { label: "Version", value: form.published ? versionName(form.version ?? "") : "Not published yet" },
                    { label: "Last changed", value: formatYardDate(form.updatedAt) },
                    { label: "Last saved by", value: form.updatedByName ? personCase(form.updatedByName) : null },
                  ]
            }
            actions={
              <>
                {mayChange ? <DashboardToolbarButton onClick={() => edit()}>Edit</DashboardToolbarButton> : null}
                {isAdmin && !client ? (
                  live ? (
                    <DashboardToolbarButton disabled={busy || Boolean(needed)} disabledReason={needed ? "A rule or an open job needs it" : undefined} onClick={() => void archive()}>
                      Take off the phones
                    </DashboardToolbarButton>
                  ) : (
                    <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void publish()}>
                      {back ? "Put back on the phones" : "Publish"}
                    </DashboardToolbarButton>
                  )
                ) : null}
                <RecordMenu
                  items={[
                    ...(client ? [] : [{ id: "blank", label: "Blank form, to read or print", onSelect: () => router.push(`/safety/forms/${formId}/preview`) }]),
                    { id: "all", label: "All form templates", onSelect: () => router.push("/safety/forms") },
                    ...(form.status === "DRAFT" && isAdmin ? [{ id: "archive", label: "Archive this draft", onSelect: () => void archive() }] : []),
                    ...(draft.canDelete(form) ? [{ id: "delete", label: "Delete this draft", onSelect: () => void draft.remove(form) }] : []),
                  ]}
                />
              </>
            }
          />

          {!client && form.status === "DRAFT" && !isAdmin ? <p className="font-sans text-[14px] leading-5 text-[#A1A1AA]">An admin puts a draft on the phones.</p> : null}
          {needed && isAdmin ? <NeededBy of={needed} /> : null}
          {live && canManage && !isAdmin ? <p className="font-sans text-[14px] leading-5 text-[#A1A1AA]">This form is on the phones, so only an admin can change it.</p> : null}
          {canManage && form.phoneCheck.length ? (
            <p className="font-sans text-[14px] leading-5 text-[#FAC775]">
              {form.phoneCheck.length === 1 ? "One thing is" : `${form.phoneCheck.length} things are`} missing before the phone can use it.{" "}
              <button type="button" className="action-link" onClick={() => setMissing(form.phoneCheck)}>
                See what
              </button>
            </p>
          ) : null}

          {client ? (
            <>
              <p className="font-sans text-[14px] leading-5 text-[#A1A1AA]">{form.readOnlyReason}</p>
              <FormSubmissions formId={form.id} client />
            </>
          ) : (
            <RecordTabs
              label={formText(form.title)}
              value={tab}
              onChange={setTab}
              tabs={[
                {
                  id: "questions",
                  label: "Questions",
                  count: asked.length,
                  empty: !asked.length && { title: "No questions yet", why: "A form without questions can't be published.", action: mayChange && { label: "Add questions", onClick: () => edit() } },
                  render: () => <FormReader title={form.title} sections={form.sections} />,
                },
                {
                  id: "filed",
                  label: "Filed forms",
                  count: form.submissionCount,
                  empty: !form.submissionCount && { title: "None filed yet", later: "Each one a technician sends shows here, newest first." },
                  render: () => <FormSubmissions formId={form.id} />,
                },
                { id: "settings", label: "Settings", render: () => <FormSettings form={form} busy={busy} onSave={mayChange ? (change) => void act(() => safetyApi.updateForm(form.id, change), "Setting saved") : undefined} /> },
                { id: "required", label: "Where required", render: () => <WhereRequired form={form} /> },
                {
                  id: "versions",
                  label: "Versions",
                  empty: !form.published && { title: "No version yet", later: "Each time the form goes on the phones with other questions, that version is kept here with who published it." },
                  render: () => <FormVersions form={form} />,
                },
                { id: "history", label: "History", render: () => <FormHistory form={form} /> },
              ]}
            />
          )}
          <MissingDialog problems={missing} sections={form.sections} onFix={mayChange ? edit : undefined} onClose={() => setMissing(null)} />
          {confirmDialog}
          {draft.dialog}
        </div>
      ) : null}
    </OpsDetailStateGate>
  );
}
