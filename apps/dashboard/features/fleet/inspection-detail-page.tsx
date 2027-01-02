"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardBadge, DashboardToolbarButton, personCase, sentenceCase, useConfirm, type DashboardBadgeVariant, type DashboardMenuItem } from "@dark-horse-safety/ui";
import { fleetApi, type FleetInspectionDetail } from "@/lib/fleet-api";
import type { FiledForm } from "@/lib/forms-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { dueWords, formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { FormBody, Picture } from "@/features/forms/form-parts";
import { ReviewPanel } from "@/features/forms/form-review";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { EmptyLine, Facts, RecordHeader, RecordLink, RecordMenu, RecordNeighbors, RecordPanel, RecordRows, RelatedList, RelatedRow } from "@/features/records/record-parts";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { dueText, splitAssetForm, itemName, type ItemOnForm } from "./asset-form";
import { CustomerLink, PersonLink, withDates } from "./asset-tabs";
import { CorrectiveActionModal } from "./corrective-action-modal";
import { FormWaiting, OpenForm, useFiledForm } from "./filed-form";
import { NoteDialog } from "./note-dialog";
import { ReinspectDialog } from "./reinspect-dialog";

const RESULT: Record<string, { label: string; variant: DashboardBadgeVariant }> = {
  PASS: { label: "Passed", variant: "success" },
  PASS_WITH_FINDINGS: { label: "Passed with findings", variant: "warning" },
  FAILED: { label: "Failed", variant: "error" },
};
const resultOf = (data: FleetInspectionDetail) =>
  RESULT[data.result] ?? { label: data.submissionNumber ? "No result on the form" : "Not done yet", variant: "neutral" as const };
/** "Good", "Out of service": what the client's form calls it. */
const said = (data: FleetInspectionDetail) => (data.clientResult ? sentenceCase(data.clientResult) : null);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const dueOn = (day: string) => dueText(formatYardDate(day), dueWords(day));
/** An item that did not pass, and whether it has passed since. */
const passedSince = (data: FleetInspectionDetail) => (data.later && data.later.result !== "FAILED" ? data.later : null);

type Dialog = "note" | "reinspect" | "corrective";

/** Previous / Next opens another inspection in the same place: a new key starts it clean. */
export function InspectionDetailPage() {
  const id = decodeURIComponent(useParams<{ id: string }>()?.id ?? "");
  return <InspectionPage key={id} id={id} />;
}

function InspectionPage({ id }: { id: string }) {
  const [data, setData] = React.useState<FleetInspectionDetail | null>(null);
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  const [version, setVersion] = React.useState(0);
  useSetHeaderBreadcrumb(`Fleet / Inspections${data ? ` / ${data.assetCode}` : ""}`);

  // A reload keeps the page on screen until the new data is in.
  React.useEffect(() => {
    let live = true;
    fleetApi
      .getInspection(id)
      .then((res) => live && setData(res.data))
      .catch(
        (err: unknown) =>
          live && setError({ message: err instanceof Error ? err.message : "Could not load this inspection", missing: err instanceof ApiError && err.status === 404 }),
      );
    return () => {
      live = false;
    };
  }, [id, version]);
  const reload = () => {
    setError(null);
    setVersion((v) => v + 1);
  };

  if (!data) {
    return (
      <OpsDetailStateGate
        loading={!error}
        skeleton={<RecordSkeleton what="the inspection" facts={6} left={[4, 6, 3]} right={[]} />}
        error={error?.message}
        errorTitle={error?.missing ? "This inspection does not exist" : undefined}
        backHref={error?.missing ? listBackHref("/fleet/inspections") : undefined}
        onRetry={reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }
  return <Inspection data={data} reload={reload} />;
}

function Inspection({ data, reload }: { data: FleetInspectionDetail; reload: () => void }) {
  const router = useRouter();
  const canManage = useCanManage();
  const [confirm, confirmDialog] = useConfirm();
  const [dialog, setDialog] = React.useState<Dialog | null>(null);
  const [busy, setBusy] = React.useState(false);
  const filed = useFiledForm(data.submissionNumber ? `asset~${data.submissionNumber}` : null);
  const split = filed.form && splitAssetForm(filed.form, data.id);

  async function raiseRepair() {
    if (!(await confirm(`Raise a repair request for ${data.assetCode}?`, { confirmLabel: "Raise repair" }))) return;
    setBusy(true);
    try {
      const res = await fleetApi.createRepairFromInspection(data.id);
      toastSuccess(res.data.message);
      reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  // After a refusal the page is read again too: someone reviewed it first, or changed it.
  async function review() {
    setBusy(true);
    try {
      await fleetApi.approveInspection(data.id, data.version ?? 1);
      toastSuccess("Inspection reviewed");
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
      reload();
    }
  }

  const { name, kind } = itemName(data.assetLabel, data.assetCode);
  const nav = data.nav;
  const notes = data.notes ?? [];
  const finding = data.findingsSummary && data.findingsSummary !== data.clientResult ? withDates(sentenceCase(data.findingsSummary)).replace(/\.$/, "") : null;
  const menu: DashboardMenuItem[] = [
    { id: "note", label: "Add a note", onSelect: () => setDialog("note") },
    { id: "print", label: "Print this page", onSelect: () => window.print() },
    // The client's forms are read-only; a record made here can be put right, with a reason.
    ...(canManage && !data.clientRecord
      ? [{ id: "edit", label: "Edit this inspection", hint: "Changes the result, the checklist and the findings. Needs a reason", onSelect: () => router.push(`/fleet/inspections/${data.id}/edit`) }]
      : []),
  ];

  return (
    <div data-readable data-print-root className="@container/form space-y-4 bg-shell p-3 sm:p-5">
      <RecordHeader
        title={[sentenceCase(name), data.inspectedAt ? formatYardDate(data.inspectedAt) : "not done yet"].filter(Boolean).join(" · ")}
        code={`${sentenceCase(data.formName || data.type || "Inspection")} ${data.submissionNumber ?? data.code}`}
        status={resultOf(data)}
        statusNote={said(data) ? `The form says: ${said(data)}` : null}
        clientRecord={data.clientRecord ? "From the client's form: read-only. Notes, repairs and re-inspections are kept beside it" : false}
        problem={
          data.result === "FAILED"
            ? { tone: passedSince(data) ? "warning" : "error", text: <><strong className="font-[590]">{said(data) ?? "Did not pass"}.</strong>{finding ? ` ${finding}.` : ""}{passedSince(data) ? " It has passed a newer inspection since." : " It stays off until a newer inspection passes it."}</> }
            : data.result === "PASS_WITH_FINDINGS"
              ? { tone: "warning", text: <><strong className="font-[590]">{said(data) ?? "Passed with findings"}.</strong>{finding ? ` ${finding}.` : ""} It can still be used.</> }
              : null
        }
        neighbors={
          nav ? (
            <RecordNeighbors
              what="inspection"
              position={nav.index}
              total={nav.total}
              onPrevious={Boolean(nav.prevId) && (() => router.push(`/fleet/inspections/${nav.prevId}`))}
              onNext={Boolean(nav.nextId) && (() => router.push(`/fleet/inspections/${nav.nextId}`))}
            />
          ) : null
        }
        actions={
          <div className="flex flex-wrap items-center gap-2" data-print-hide>
            <OpenForm id={filed.id} />
            <RecordMenu items={menu} />
          </div>
        }
        facts={[
          { label: "Asset", value: <><RecordLink href={`/fleet/assets/${encodeURIComponent(data.assetCode)}`}>{data.assetCode}</RecordLink>{kind ? `, ${sentenceCase(kind).toLowerCase()}` : ""}</> },
          { label: data.submissionNumber ? "Truck on the form" : "Truck", value: data.truck ? <RecordLink href={data.truck.href}>{data.truck.name}</RecordLink> : null },
          { label: "Job", value: data.workOrderCode ? <RecordLink href={data.workOrderId ? `/operations/work-orders/${data.workOrderId}` : null}>{data.workOrderCode}</RecordLink> : null },
          { label: "Customer", value: data.customer ? <CustomerLink customer={data.customer} /> : null },
          { label: data.inspectedAt ? "Inspected by" : "To be done by", value: data.person ? <PersonLink person={data.person} /> : null },
          { label: "Due", value: !data.inspectedAt && data.dueAt ? dueOn(data.dueAt) : null },
          { label: "Serial number", value: data.serial ? <>{data.serial}{data.serialFlag ? <span className="block text-[13px] text-[#FFB900]">{sentenceCase(data.serialFlag)}</span> : null}</> : null },
          { label: "Mileage", value: data.mileage?.toLocaleString("en-US") },
        ]}
      />
      {!data.clientRecord && data.status === "NEEDS_REVIEW" ? (
        <ReviewPanel
          title="Waiting for review"
          lines={["Reviewed means a manager has read it. The result and the asset stay as they are."]}
          actions={
            canManage ? (
              <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void review()}>
                Mark as reviewed
              </DashboardToolbarButton>
            ) : null
          }
        />
      ) : null}
      <ThisItem data={data} form={filed.form} finding={finding} others={split?.others.length ?? 0} />
      <Followed data={data} canManage={canManage} busy={busy} onRepair={() => void raiseRepair()} onDialog={setDialog} />
      <OtherItems items={split?.others ?? []} />
      <FormWaiting filed={filed} />
      {split ? <FormBody form={split.rest} /> : null}
      <RelatedList
        title="Notes"
        icon="activity"
        items={[...notes].reverse()}
        getKey={(note) => `${note.at}${note.text}`}
        render={(note) => <RelatedRow title={note.text} meta={[personCase(note.by), formatYardDateTime(note.at)]} />}
      />
      {data.editedAt ? (
        <EmptyLine>
          Changed in the app {formatYardDateTime(data.editedAt)}
          {data.editedBy ? ` by ${personCase(data.editedBy)}` : ""}
          {data.editReason ? `. Reason: ${sentenceCase(data.editReason).toLowerCase()}` : ""}
          {data.editDetails ? `. ${data.editDetails}` : ""}
        </EmptyLine>
      ) : null}

      {dialog === "note" ? (
        <NoteDialog
          about={`Kept beside this inspection of ${data.assetCode}`}
          save={(note) => fleetApi.addInspectionNote(data.id, note)}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            reload();
          }}
        />
      ) : null}
      {dialog === "reinspect" ? <ReinspectDialog data={data} onClose={() => setDialog(null)} onCreated={(created) => router.push(`/fleet/inspections/${created}`)} /> : null}
      <CorrectiveActionModal key={dialog === "corrective" ? data.id : "closed"} inspection={dialog === "corrective" ? data : null} onClose={() => setDialog(null)} onCreated={reload} />
      {confirmDialog}
    </div>
  );
}

/** Which of the form's pictures are this item's: only what the form itself says. */
function aboutPictures(data: FleetInspectionDetail, others: number) {
  const item = data.item;
  if (!item) return null;
  if (item.match === "FORM") return "The whole form is about this item. Its answers and pictures are below.";
  const all = item.formPhotoCount;
  if (!all) return null;
  const pictures = count(all, "picture", "pictures");
  if (item.photos.length) {
    return all === item.photos.length ? null : `The form has ${pictures}. The client's files tie all of them to every item on it; ${item.photos.length === 1 ? "this one is" : "these are"} from this item's own row. The rest are below.`;
  }
  return item.match === "ROW"
    ? `This item's row on the form has no picture. The form's ${pictures} ${all === 1 ? "is" : "are"} below.`
    : `The form has ${pictures}${others ? ` for ${others + 1} items` : ""} and does not say which ${all === 1 ? "item it shows" : "one shows this item"}. ${all === 1 ? "It is" : "They are"} below.`;
}

/** What was recorded about this one item, before the rest of the form. */
function ThisItem({ data, form, finding, others }: { data: FleetInspectionDetail; form: FiledForm | null; finding: string | null; others: number }) {
  const item = data.item;
  const checklist = data.checklistItems ?? [];
  const pictures = aboutPictures(data, others);
  // A form about one item shows its pictures in its own place below, once.
  const photos = item?.match === "ROW" ? item.photos : [];
  return (
    <>
      <RecordPanel title="This item" icon="clipboard">
        <div className="space-y-4">
          <Facts
            className="sm:grid-cols-4"
            items={[
              { label: "Result", value: said(data) ?? resultOf(data).label },
              { label: "On the form as", value: item?.description ? sentenceCase(item.description) : null },
              { label: "Found", value: finding },
              { label: others ? "Comment for the whole form" : "Comment", value: item?.comment ? sentenceCase(item.comment) : null },
            ]}
          />
          {photos.length ? (
            <div className="flex flex-wrap gap-2">
              {photos.map((photo) => (
                <Picture key={photo.url} photo={photo} label={`${sentenceCase(photo.caption)}, ${data.assetCode}`} />
              ))}
            </div>
          ) : null}
          {pictures ? <EmptyLine>{pictures}</EmptyLine> : null}
          {!item && !checklist.length ? <EmptyLine>{data.inspectedAt ? "Nothing else was written down for this inspection" : "It has not been done yet"}</EmptyLine> : null}
          {item && form && !item.match && !item.formPhotoCount && others ? <EmptyLine>The form gives a result for this item and nothing else about it.</EmptyLine> : null}
        </div>
      </RecordPanel>
      {checklist.length ? (
        <RecordPanel title="Checklist" icon="clipboard">
          <RecordRows
            items={checklist}
            getKey={(line) => line.label}
            render={(line) => (
              <RelatedRow
                title={sentenceCase(line.label)}
                meta={[line.note || line.detail ? sentenceCase(line.note || line.detail) : null]}
                trailing={<DashboardBadge variant={line.result === "FAIL" ? "error" : line.result === "PASS" ? "success" : "neutral"}>{line.result === "FAIL" ? "Fail" : line.result === "PASS" ? "Pass" : "Not answered"}</DashboardBadge>}
              />
            )}
          />
        </RecordPanel>
      ) : null}
    </>
  );
}

/** What came after it, and for one that did not pass, what can be done. Nothing at all on an item that passed. */
function Followed({ data, canManage, busy, onRepair, onDialog }: { data: FleetInspectionDetail; canManage: boolean; busy: boolean; onRepair: () => void; onDialog: (dialog: Dialog) => void }) {
  const { linkedRepair: repair, reInspection, correctiveActions } = data;
  const failed = data.result === "FAILED";
  const repairable = canManage && !repair && !passedSince(data) && (failed || data.result === "PASS_WITH_FINDINGS");
  const reviewed = data.reviewedAt ? `Reviewed ${formatYardDate(data.reviewedAt)}${data.reviewedBy ? ` by ${personCase(data.reviewedBy)}` : ""}` : null;
  const later = data.later;
  const any = Boolean(later || repair || reInspection || correctiveActions.length || reviewed);
  if (!any && !failed && !repairable) return null;
  return (
    <RecordPanel title={any ? "What followed" : "What to do next"} icon="sync">
      <div className="space-y-4">
        {any ? (
          <RecordRows
            items={[
              ...(later
                ? [{ id: "later", title: <RecordLink href={`/fleet/inspections/${later.id}`}>Newer inspection, {formatYardDate(later.inspectedAt)}</RecordLink>, meta: [RESULT[later.result]?.label] }]
                : []),
              ...(repair
                ? [{ id: "repair", title: <RecordLink href={`/fleet/repair-requests/${repair.code}`}>Repair {repair.code}</RecordLink>, meta: [sentenceCase(repair.issue), repair.statusLabel ? sentenceCase(repair.statusLabel) : null] }]
                : []),
              ...(reInspection
                ? [{ id: "again", title: <RecordLink href={`/fleet/inspections/${reInspection.id}`}>Re-inspection {reInspection.code}</RecordLink>, meta: [reInspection.dueAt ? dueOn(reInspection.dueAt) : null, personCase(reInspection.inspectorName)] }]
                : []),
              ...correctiveActions.map((action) => ({
                id: action.id,
                title: `Corrective action ${action.code}`,
                meta: [sentenceCase(action.description), `For ${personCase(action.assignedTo)}`, action.dueAt ? dueOn(action.dueAt) : null],
              })),
              ...(reviewed ? [{ id: "reviewed", title: reviewed, meta: [] }] : []),
            ]}
            getKey={(line) => line.id}
            render={(line) => <RelatedRow title={line.title} meta={line.meta} />}
          />
        ) : (
          <EmptyLine>{failed ? "It did not pass, and no repair, re-inspection or corrective action is on file for it yet." : "It passed with findings, and no repair is on file for it yet."}</EmptyLine>
        )}
        {canManage ? (
          <div className="flex flex-wrap gap-2 empty:hidden" data-print-hide>
            {repairable ? <DashboardToolbarButton disabled={busy} onClick={onRepair}>Raise a repair</DashboardToolbarButton> : null}
            {failed && !reInspection && !passedSince(data) ? <DashboardToolbarButton onClick={() => onDialog("reinspect")}>Re-inspect it</DashboardToolbarButton> : null}
            {failed ? <DashboardToolbarButton onClick={() => onDialog("corrective")}>Add a corrective action</DashboardToolbarButton> : null}
          </div>
        ) : null}
      </div>
    </RecordPanel>
  );
}

/** The other items the technician checked on the same form, the ones that did not pass first. */
function OtherItems({ items }: { items: ItemOnForm[] }) {
  return (
    <RelatedList
      title="Other items on this form"
      icon="document"
      first={6}
      items={items}
      getKey={(item) => item.href}
      render={(item) => (
        <RelatedRow
          title={<RecordLink href={item.href}>{itemName(item.name, item.code).name}</RecordLink>}
          meta={[item.code]}
          trailing={item.failed ? <span className="font-[590] text-[#FF8A8C]">{item.result}</span> : item.result}
        />
      )}
    />
  );
}
