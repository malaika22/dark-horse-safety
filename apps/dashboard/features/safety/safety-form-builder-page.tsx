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
  type SafetyFieldLibraryCategory,
  type SafetyFormDetail,
  type SafetyFormField,
  type SafetyFormSection,
  type SafetyFormSubmissionRow,
} from "@/lib/safety-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";
import { useDebouncedValue, useUrlParams } from "@/lib/use-url-search";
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
import { FormQuestions, askedQuestions, askedWhen, formStatus } from "./safety-form-questions";
import { FormSettings, FormVersions, PhoneCheck, WhereRequired, useDeleteDraft, usePhoneCheck } from "./safety-form-tabs";

function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function DragHandle() {
  return (
    <span
      className="mt-1 flex h-8 w-5 shrink-0 cursor-grab items-center justify-center text-[#A1A1AA]"
      aria-hidden
    >
      <svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor">
        <circle cx="2" cy="2" r="1.2" />
        <circle cx="8" cy="2" r="1.2" />
        <circle cx="2" cy="8" r="1.2" />
        <circle cx="8" cy="8" r="1.2" />
        <circle cx="2" cy="14" r="1.2" />
        <circle cx="8" cy="14" r="1.2" />
      </svg>
    </span>
  );
}

function TrashBtn({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#A1A1AA] transition hover:bg-[#18181B] hover:text-[#E4E4E7]"
      aria-label="Delete"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
        <path
          d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m2 0v12a2 2 0 01-2 2H9a2 2 0 01-2-2V7h10z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

function RequiredToggle({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2">
      <span className="font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
        Required
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        onClick={() => onChange(!value)}
        className={cn(
          "relative h-5 w-9 rounded-full transition",
          value ? "bg-[#A1A1A1]" : "bg-[#27272A]",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 h-4 w-4 rounded-full bg-white transition",
            value ? "left-4" : "left-0.5",
          )}
        />
      </button>
    </label>
  );
}

function FieldRow({
  field,
  asked,
  selected,
  onSelect,
  onChange,
  onDelete,
}: {
  field: SafetyFormField;
  /** When it is asked, if not always. */
  asked: string | null;
  selected?: boolean;
  onSelect: () => void;
  onChange: (next: SafetyFormField) => void;
  onDelete: () => void;
}) {
  const choices = field.type === "DROPDOWN" || field.type === "SINGLE_CHOICE" || field.type === "MULTIPLE_CHOICES";
  return (
    <div className={cn("flex items-start gap-2 rounded-lg p-2", selected && "ring-1 ring-[#3B82F6]")} onClick={onSelect}>
      <div className="min-w-0 flex-1 space-y-1 font-sans text-[13px] leading-5 text-[#A1A1AA]">
        <LabelBox label="Question" value={field.label} lines={field.type === "STATIC_TEXT"} onChange={(label) => onChange({ ...field, label })} onFocus={onSelect} />
        <p>
          {sentenceCase(field.type.replace(/_/g, " "))}
          {field.required ? " · Required" : ""}
          {choices ? ` · ${(field.options ?? []).join(", ") || "No choices yet"}` : ""}
        </p>
        {asked ? <p>{asked}</p> : null}
      </div>
      <TrashBtn onClick={onDelete} />
    </div>
  );
}

/** A question can be long: the box grows with it. Only words to read (`lines`) can have more than one line. */
function LabelBox({ label, value, lines, onChange, onFocus }: { label: string; value: string; lines?: boolean; onChange: (value: string) => void; onFocus?: () => void }) {
  return (
    <textarea
      aria-label={label}
      // For a browser that does not size the box to its text.
      rows={value.split("\n").reduce((rows, text) => rows + Math.max(1, Math.ceil(text.length / 70)), 0)}
      className="field-sizing-content w-full resize-none rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] px-3 py-2 font-sans text-[14px] leading-5 text-[#E4E4E7] outline-none focus:border-[#3B82F6]"
      value={value}
      onFocus={onFocus}
      onChange={(event) => onChange(lines ? event.target.value : event.target.value.replace(/\n/g, " "))}
    />
  );
}

function SectionCard({
  section,
  allFields,
  selectedFieldId,
  onSelectField,
  onChange,
  onDelete,
}: {
  section: SafetyFormSection;
  allFields: SafetyFormField[];
  selectedFieldId: string | null;
  onSelectField: (id: string) => void;
  onChange: (next: SafetyFormSection) => void;
  onDelete: () => void;
}) {
  function updateField(idx: number, next: SafetyFormField) {
    const fields = section.fields.slice();
    fields[idx] = next;
    onChange({ ...section, fields });
  }

  function deleteField(idx: number) {
    onChange({
      ...section,
      fields: section.fields.filter((_, i) => i !== idx),
    });
  }

  function addField() {
    const id = uid("f");
    onChange({
      ...section,
      fields: [
        ...section.fields,
        {
          id,
          type: "TEXT",
          label: "NEW FIELD",
          placeholder: "WRITE INFO",
        },
      ],
    });
    onSelectField(id);
  }

  return (
    <div className="flex gap-2 rounded-lg border-[0.5px] border-[#18181B] bg-[#18181B] p-4">
      <DragHandle />
      <div className="min-w-0 flex-1 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <input
            className="w-full bg-transparent font-sans text-[13px] font-medium uppercase readable:normal-case text-[#E4E4E7] outline-none"
            value={section.title}
            onChange={(e) => onChange({ ...section, title: e.target.value })}
          />
          <div className="flex shrink-0 items-center gap-2">
            <RequiredToggle
              value={!!section.required}
              onChange={(required) => onChange({ ...section, required })}
            />
            <TrashBtn onClick={onDelete} />
          </div>
        </div>

        <div className="space-y-3">
          {section.fields.map((field, idx) => (
            <FieldRow
              key={field.id}
              field={field}
              asked={askedWhen(field, allFields)}
              selected={selectedFieldId === field.id}
              onSelect={() => onSelectField(field.id)}
              onChange={(next) => updateField(idx, next)}
              onDelete={() => deleteField(idx)}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={addField}
          className="action-link font-sans text-[12px] uppercase readable:normal-case"
        >
          + Add a question
        </button>
      </div>
    </div>
  );
}

function FieldLibraryPanel({
  library,
  selectedField,
  asked,
  onAdd,
  onUpdateField,
}: {
  library: SafetyFieldLibraryCategory[];
  selectedField: SafetyFormField | null;
  asked: string | null;
  onAdd: (type: string, label: string) => void;
  onUpdateField: (next: SafetyFormField) => void;
}) {
  const [tab, setTab] = React.useState<"library" | "field">(
    "library",
  );

  React.useEffect(() => {
    if (selectedField) setTab("field");
  }, [selectedField?.id]);

  return (
    <aside className="flex w-full shrink-0 flex-col rounded-lg border-[0.5px] border-[#18181B] bg-[#141414] lg:sticky lg:top-3 lg:w-[280px] lg:self-start">
      <div className="flex border-b-[0.5px] border-[#18181B]">
        {(
          [
            ["library", "Add a question"],
            ["field", "Question settings"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={cn(
              "flex-1 px-2 py-3 font-sans text-[12px] uppercase readable:normal-case",
              tab === id
                ? "border-b-2 border-[#3B82F6] text-[#E4E4E7]"
                : "text-[#A1A1AA]",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "library" ? (
        <div className="max-h-[70vh] space-y-5 overflow-y-auto p-4">
          {library.map((cat) => (
            <div key={cat.category}>
              <p className="mb-2 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                {cat.category}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {cat.items.map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => onAdd(item.type, item.label)}
                    className="rounded-lg border-[0.5px] border-[#18181B] bg-[#18181B] px-2 py-2.5 text-left font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7] transition hover:border-[#3B82F6]"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3 p-4">
          {selectedField ? (
            <>
              <LabelBox label="Question" value={selectedField.label} lines={selectedField.type === "STATIC_TEXT"} onChange={(label) => onUpdateField({ ...selectedField, label })} />
              {asked ? (
                <div className="space-y-1 font-sans text-[13px] leading-5 text-[#A1A1AA]">
                  <p>{asked}</p>
                  <button type="button" onClick={() => onUpdateField({ ...selectedField, visibleWhen: undefined })} className="action-link">
                    Always ask it
                  </button>
                </div>
              ) : null}
              <label className="block space-y-1">
                <span className="font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                  Placeholder
                </span>
                <input
                  className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7] outline-none"
                  value={selectedField.placeholder ?? ""}
                  onChange={(e) =>
                    onUpdateField({
                      ...selectedField,
                      placeholder: e.target.value,
                    })
                  }
                />
              </label>
              <label className="block space-y-1">
                <span className="font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                  Type
                </span>
                <p className="font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7]">
                  {selectedField.type}
                </p>
              </label>
              <RequiredToggle
                value={!!selectedField.required}
                onChange={(required) =>
                  onUpdateField({ ...selectedField, required })
                }
              />
              {(selectedField.type === "DROPDOWN" ||
                selectedField.type === "SINGLE_CHOICE" ||
                selectedField.type === "MULTIPLE_CHOICES") && (
                <label className="block space-y-1">
                  <span className="font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                    Options (one per line)
                  </span>
                  <OptionsBox
                    key={selectedField.id}
                    options={selectedField.options ?? []}
                    onChange={(options) => onUpdateField({ ...selectedField, options })}
                    className="min-h-[100px] w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7] outline-none"
                  />
                </label>
              )}
            </>
          ) : (
            <p className="font-sans text-[13px] text-[#A1A1AA]">
              Choose a question to change its settings.
            </p>
          )}
        </div>
      )}
    </aside>
  );
}

/** Keeps the text as typed (a new empty line, a space at the end); the form gets the cleaned list. */
function OptionsBox({ options, onChange, className }: { options: string[]; onChange: (options: string[]) => void; className: string }) {
  const [text, setText] = React.useState(() => options.join("\n"));
  return (
    <textarea
      className={className}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onChange(event.target.value.split("\n").map((line) => line.trim()).filter(Boolean));
      }}
    />
  );
}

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

const newField = (type: string, label: string): SafetyFormField => {
  const choices = ["DROPDOWN", "SINGLE_CHOICE", "MULTIPLE_CHOICES"].includes(type);
  return { id: uid("f"), type, label, options: choices ? ["OPTION 1", "OPTION 2", "OPTION 3"] : undefined };
};
const newSection = (field: SafetyFormField): SafetyFormSection => ({ id: uid("sec"), title: "NEW SECTION", required: false, fields: [field] });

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
  const [title, setTitle] = React.useState("");
  const [sections, setSections] = React.useState<SafetyFormSection[]>([]);
  const [editing, setEditing] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [selectedFieldId, setSelectedFieldId] = React.useState<string | null>(null);

  useSetHeaderBreadcrumb(form?.title ? `Safety & Comp. / Forms / ${form.title}` : "Safety & Comp. / Forms");
  useSetHeaderActions(null, [formId]);

  const show = React.useCallback((next: SafetyFormDetail) => {
    setForm(next);
    setTitle(next.title);
    setSections(next.sections);
    setDirty(false);
  }, []);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      show((await safetyApi.getForm(formId)).data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load form");
    } finally {
      setLoading(false);
    }
  }, [formId, show]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function act(step: () => Promise<{ data: SafetyFormDetail }>, said: string) {
    setBusy(true);
    try {
      show((await step()).data);
      toastSuccess(said);
      return true;
    } catch (err) {
      toastApiError(err);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!form) return;
    if (
      live &&
      !(await confirm(
        `Publish your changes as ${versionName(form.nextVersion ?? "").toLowerCase()}? Technicians get it at once, and one that is started but not sent has to be looked at again. Forms already filed stay on the version they were filled in on.`,
        { confirmLabel: "Publish the changes" },
      ))
    )
      return;
    if (await act(() => safetyApi.updateForm(form.id, { title: title.trim() || form.title, sections }), live ? "Your changes are on the phones" : "Form saved")) setEditing(false);
  }

  async function stopEditing() {
    if (!form) return;
    if (dirty && !(await confirm("Leave without saving? Your changes to this form are lost.", { confirmLabel: "Leave without saving", destructive: true }))) return;
    show(form);
    setEditing(false);
  }

  async function publish() {
    if (!form) return;
    const again = form.status === "ARCHIVED" && form.published;
    const name = formText(form.title);
    const who = form.managersOnly ? "admins and supervisors can open it and send it in, and technicians whose job requires it" : "every technician can open it and send it in, and it can be required on jobs";
    if (
      !(await confirm(`Put “${name}” ${again ? "back " : ""}on the phones${form.nextVersion ? ` as ${versionName(form.nextVersion).toLowerCase()}` : ""}? From then on ${who}.`, {
        confirmLabel: again ? "Put back on the phones" : "Publish",
      }))
    )
      return;
    await act(() => safetyApi.publishForm(form.id), "It is on the phones now");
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

  const change = (next: (sections: SafetyFormSection[]) => SafetyFormSection[]) => {
    setSections(next);
    setDirty(true);
  };

  function addLibraryField(type: string, label: string) {
    const field = newField(type, label);
    change((prev) => (prev.length ? prev.map((section, index) => (index === prev.length - 1 ? { ...section, fields: [...section.fields, field] } : section)) : [newSection(field)]));
    setSelectedFieldId(field.id);
  }

  const allFields = sections.flatMap((section) => section.fields);
  const asked = askedQuestions(sections);
  const selectedField = allFields.find((field) => field.id === selectedFieldId) ?? null;
  const client = Boolean(form?.clientHistory);
  const live = form?.status === "ACTIVE";
  const needed = form?.neededBy && (form.neededBy.rules.length || form.neededBy.jobs.length) ? form.neededBy : null;
  const unsaved = editing ? "Save or leave your changes first" : undefined;
  const mayChange = !client && (live ? isAdmin : canManage);
  const checked = usePhoneCheck(sections, editing);
  const draft = useDeleteDraft(() => router.push("/safety/forms"));

  return (
    <OpsDetailStateGate loading={loading} skeleton={<RecordSkeleton what="the form" facts={4} tabs={3} left={[8]} right={[]} />} error={error} onRetry={() => void load()}>
      {form ? (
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
                {mayChange && !editing ? (
                  <DashboardToolbarButton
                    onClick={() => {
                      setTab("");
                      setEditing(true);
                    }}
                  >
                    Edit
                  </DashboardToolbarButton>
                ) : null}
                {isAdmin && !client ? (
                  live ? (
                    <DashboardToolbarButton disabled={busy || editing || Boolean(needed)} disabledReason={unsaved ?? (needed ? "A rule or an open job needs it" : undefined)} onClick={() => void archive()}>
                      Take off the phones
                    </DashboardToolbarButton>
                  ) : (
                    <DashboardToolbarButton variant="primary" disabled={busy || editing || form.phoneCheck.length > 0} disabledReason={unsaved ?? (form.phoneCheck.length ? "The phone can't use it yet: the list below says why" : undefined)} onClick={() => void publish()}>
                      {form.status === "ARCHIVED" && form.published ? "Put back on the phones" : "Publish"}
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
          {!client && canManage && (editing ? checked : !live || form.phoneCheck.length > 0) ? <PhoneCheck problems={(editing && checked) || form.phoneCheck} /> : null}

          {client ? (
            <>
              <p className="font-sans text-[14px] leading-5 text-[#A1A1AA]">{form.readOnlyReason}</p>
              <FormSubmissions formId={form.id} client />
            </>
          ) : editing ? (
            <div className="space-y-4">
              <DashboardPanel className="flex flex-wrap items-center justify-between gap-3 p-4">
                <p className="max-w-2xl font-sans text-[14px] leading-5 text-[#A1A1AA]">
                  {live ? `This form is on the phones, so your changes become ${versionName(form.nextVersion ?? "").toLowerCase()} and technicians get it at once. Forms already filed stay on the version they were filled in on.` : "Technicians see nothing of this until the form is published."}
                </p>
                <div className="flex gap-2">
                  <DashboardToolbarButton disabled={busy} onClick={() => void stopEditing()}>
                    Cancel
                  </DashboardToolbarButton>
                  <DashboardToolbarButton variant="primary" disabled={!dirty || busy} disabledReason={dirty ? undefined : "Nothing changed yet"} onClick={() => void save()}>
                    {busy ? "Saving…" : live ? "Publish the changes" : "Save"}
                  </DashboardToolbarButton>
                </div>
              </DashboardPanel>
              <div className="flex min-w-0 flex-col-reverse gap-4 lg:flex-row">
                <div className="min-w-0 flex-1 space-y-4">
                  <LabelBox
                    label="Name of the form"
                    value={title}
                    onChange={(value) => {
                      setTitle(value);
                      setDirty(true);
                    }}
                  />
                  {sections.map((section, idx) => (
                    <SectionCard
                      key={section.id}
                      section={section}
                      allFields={allFields}
                      selectedFieldId={selectedFieldId}
                      onSelectField={setSelectedFieldId}
                      onChange={(next) => change((prev) => prev.map((one, i) => (i === idx ? next : one)))}
                      onDelete={() => change((prev) => prev.filter((_, i) => i !== idx))}
                    />
                  ))}
                  <DashboardToolbarButton onClick={() => change((prev) => [...prev, newSection(newField("TEXT", "NEW FIELD"))])}>Add a section</DashboardToolbarButton>
                </div>
                <FieldLibraryPanel
                  library={form.fieldLibrary}
                  selectedField={selectedField}
                  asked={selectedField && askedWhen(selectedField, allFields)}
                  onAdd={addLibraryField}
                  onUpdateField={(next) => change((prev) => prev.map((section) => ({ ...section, fields: section.fields.map((field) => (field.id === next.id ? next : field)) })))}
                />
              </div>
            </div>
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
                  empty: !allFields.length && { title: "No questions yet", why: "A form without questions can't be published." },
                  render: () => <FormQuestions sections={form.sections} />,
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
          {confirmDialog}
          {draft.dialog}
        </div>
      ) : null}
    </OpsDetailStateGate>
  );
}
