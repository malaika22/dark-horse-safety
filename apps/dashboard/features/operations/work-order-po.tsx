"use client";

import * as React from "react";
import { DashboardModal, DashboardTextAreaField, DashboardTextField, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { assetUrl } from "@/lib/api";
import { crmApi, type CrmJobPacket } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate, yardTodayYmd } from "@/lib/yard-time";
import { EmptyLine, Facts, RecordPanel } from "@/features/records/record-parts";

const LINK = "underline decoration-[#52525B] underline-offset-2 hover:decoration-current";
/** Uploads go in as JSON (base64), which the API caps at 12 MB: keep the file well under it. */
const MAX_FILE_BYTES = 8 * 1024 * 1024;

/**
 * The customer PO of a job: required or not, number, date and file. `onAdd` is given only to people who may change it.
 * A client job that needed a PO and has no number says so as a fact; nothing is asked of anyone.
 */
export function CustomerPo({ packet, onAdd, onRequest }: { packet: CrmJobPacket; onAdd?: (() => void) | null | false; onRequest?: (() => void) | null | false }) {
  const { po } = packet;
  const facts = [
    { label: "Required", value: po.required ? "Yes" : po.notRequired ? "No" : null },
    { label: "Number", value: po.number },
    { label: "PO date", value: po.date ? formatYardDate(po.date) : null },
    {
      label: "File",
      value: po.fileUrl ? (
        <a href={assetUrl(po.fileUrl)} target="_blank" rel="noreferrer" className={LINK}>
          {po.fileName ?? "Open the file"}
        </a>
      ) : (
        po.fileName
      ),
    },
    { label: "Requested from the customer", value: po.requestedAt && !po.number ? formatYardDate(po.requestedAt) : null },
  ];
  const note = po.number
    ? null
    : po.missing
      ? "This job needs a customer PO, and none is on file."
      : po.required
        ? po.received
          ? "The PO was marked received. Its number was not recorded."
          : "The client's record says a PO was required. It gives no number."
        : null;
  const nothing = !facts.some((fact) => fact.value);
  if (nothing && !onAdd) return null;
  return (
    <RecordPanel
      title="Customer PO"
      icon="document"
      trailing={
        onAdd ? (
          <div className="flex flex-wrap justify-end gap-2">
            {onRequest && !po.number ? <DashboardToolbarButton onClick={onRequest}>{po.requestedAt ? "Ask again" : "Ask the customer"}</DashboardToolbarButton> : null}
            <DashboardToolbarButton onClick={onAdd}>{po.number ? "Change PO" : "Add PO"}</DashboardToolbarButton>
          </div>
        ) : null
      }
    >
      {note ? <p className={`mb-4 font-sans text-[14px] leading-5 ${po.missing ? "text-[#FFB900]" : "text-[#A1A1AA]"}`}>{note}</p> : null}
      {nothing ? <EmptyLine>No PO on this job yet.</EmptyLine> : <Facts items={facts} />}
    </RecordPanel>
  );
}

function fileAsBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"));
    reader.readAsDataURL(file);
  });
}

/**
 * "Add PO": the customer's number, and the PO's date and file when the office has them. Render it only while it is
 * open, so it starts from what the job has now.
 */
export function AddPoModal({ packet, onClose, onDone }: { packet: CrmJobPacket; onClose: () => void; onDone: () => void }) {
  const [number, setNumber] = React.useState(packet.po.number ?? "");
  const [date, setDate] = React.useState(packet.po.date ?? "");
  const [file, setFile] = React.useState<File | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function save() {
    if (!number.trim()) {
      setError("Enter the PO number");
      return;
    }
    if (file && file.size > MAX_FILE_BYTES) {
      toastApiError(new Error("The file is over 8 MB"));
      return;
    }
    setBusy(true);
    try {
      const saved = file
        ? (await crmApi.uploadFile({ folder: `work-orders/${packet.id}/po`, fileName: file.name, mimeType: file.type || undefined, contentBase64: await fileAsBase64(file) })).data
        : null;
      await crmApi.attachWorkOrderPo(packet.id, {
        poNumber: number.trim(),
        poDate: date || undefined,
        fileName: saved ? file?.name : undefined,
        fileUrl: saved?.url,
      });
      toastSuccess("PO saved");
      onDone();
      onClose();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open
      onClose={onClose}
      title={packet.po.number ? "Change PO" : "Add PO"}
      widthClassName="max-w-[440px]"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save PO"}
          </DashboardToolbarButton>
        </div>
      }
    >
      <div data-readable className="space-y-4">
        <DashboardTextField
          label="PO number"
          value={number}
          maxLength={120}
          error={error}
          onChange={(e) => {
            setNumber(e.target.value);
            setError(null);
          }}
          placeholder="The customer's PO, AFE or cost code"
        />
        <DashboardTextField label="PO date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <label className="block space-y-2 font-sans text-[13px] text-[#A1A1AA]">
          <span>PO file{packet.po.fileName ? ` (on file: ${packet.po.fileName})` : ""}</span>
          <input
            type="file"
            accept=".pdf,image/*"
            className="block w-full text-[13px] text-[#E4E4E7] file:mr-3 file:rounded-md file:border-0 file:bg-[#27272A] file:px-3 file:py-1.5 file:text-[#E4E4E7]"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
      </div>
    </DashboardModal>
  );
}

type Sent = Awaited<ReturnType<typeof crmApi.requestWorkOrderPo>>["data"];

/** "Ask the customer for a PO": an email to the customer, then what was sent. Render it only while it is open. */
export function RequestPoModal({ packet, onClose, onDone }: { packet: CrmJobPacket; onClose: () => void; onDone: () => void }) {
  const [to, setTo] = React.useState("");
  const [cc, setCc] = React.useState("");
  const [subject, setSubject] = React.useState(`Purchase order needed for ${packet.code}`);
  const [message, setMessage] = React.useState(`Please send the purchase order for work order ${packet.code}.`);
  const [neededBy, setNeededBy] = React.useState("");
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [sent, setSent] = React.useState<Sent | null>(null);
  const typed = React.useRef(false);

  // The API writes the email to the job's contact; whatever is typed meanwhile stays.
  React.useEffect(() => {
    let live = true;
    crmApi.getWorkOrderPoStatus(packet.id).then(
      ({ data }) => {
        if (!live || typed.current || !data.compose) return;
        setTo(data.compose.to);
        setSubject(data.compose.subject);
        setMessage(data.compose.message);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [packet.id]);

  const isEmail = (text: string) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(text.trim());
  const wrong = {
    to: isEmail(to) ? null : "Enter one email address",
    cc: !cc.trim() || isEmail(cc) ? null : "Enter one email address, or leave it empty",
    subject: subject.trim() ? null : "Enter a subject",
    neededBy: neededBy && neededBy < yardTodayYmd() ? "This day has passed" : null,
  };

  async function send() {
    setTried(true);
    if (Object.values(wrong).some(Boolean)) return;
    setBusy(true);
    try {
      const { data } = await crmApi.requestWorkOrderPo(packet.id, {
        to: to.trim(),
        cc: cc.trim() || undefined,
        subject: subject.trim(),
        message: message.trim() || undefined,
        neededBy: neededBy ? formatYardDate(neededBy) : undefined,
      });
      setSent(data);
      onDone();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <DashboardModal
        open
        onClose={onClose}
        title={sent.emailed ? "PO request sent" : "PO request not emailed"}
        widthClassName="max-w-[480px]"
        footer={<DashboardToolbarButton variant="primary" onClick={onClose}>Done</DashboardToolbarButton>}
      >
        <div data-readable className="space-y-4">
          {sent.emailed ? null : (
            <p role="alert" className="font-sans text-[14px] leading-5 text-[#FFB900]">No email service is set up for this app, so nothing was sent. The job notes that a PO was asked for; please contact the customer yourself.</p>
          )}
          <Facts
            items={[
              { label: "Work order", value: sent.code },
              { label: "To", value: sent.to },
              { label: "Cc", value: sent.cc },
              { label: "Subject", value: sent.subject },
              { label: "Needed by", value: sent.neededBy },
            ]}
          />
        </div>
      </DashboardModal>
    );
  }

  return (
    <DashboardModal
      open
      onClose={onClose}
      title="Ask the customer for a PO"
      widthClassName="max-w-[520px]"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void send()}>
            {busy ? "Sending…" : "Send request"}
          </DashboardToolbarButton>
        </div>
      }
    >
      <div data-readable className="space-y-4">
        <DashboardTextField
          label="To *"
          type="email"
          value={to}
          maxLength={300}
          error={tried ? wrong.to : null}
          onChange={(e) => {
            typed.current = true;
            setTo(e.target.value);
          }}
          placeholder="The customer's email address"
        />
        <DashboardTextField label="Cc" type="email" value={cc} maxLength={300} error={tried ? wrong.cc : null} onChange={(e) => setCc(e.target.value)} />
        <DashboardTextField label="Subject *" value={subject} maxLength={500} error={tried ? wrong.subject : null} onChange={(e) => {
            typed.current = true;
            setSubject(e.target.value);
          }} />
        <DashboardTextAreaField label="Message" value={message} maxLength={8000} rows={4} onChange={(e) => {
            typed.current = true;
            setMessage(e.target.value);
          }} />
        <DashboardTextField label="Needed by" type="date" value={neededBy} error={tried ? wrong.neededBy : null} onChange={(e) => setNeededBy(e.target.value)} />
      </div>
    </DashboardModal>
  );
}
