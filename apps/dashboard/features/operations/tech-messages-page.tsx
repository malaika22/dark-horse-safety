"use client";

import * as React from "react";
import { DashboardBadge, DashboardDrawer, DashboardPagination, DashboardPanel, DashboardTextAreaField, DashboardToolbarButton, cn, personCase, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { assetUrl } from "@/lib/api";
import { techMessagesApi, type TechMessage, type TechMessageDetail } from "@/lib/tech-messages-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { pushUrl, useUrlParams, useUrlReady, useUrlValue } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { RecordLoad, RecordSearch, RecordSelect, useRecordData } from "@/features/records/record-list";
import { Facts, RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { useIsAdmin } from "@/features/settings/settings-frame";
import { ListSkeleton, TableSkeleton } from "@/features/loading/skeletons";

const FILTERS = { q: "", state: "", kind: "", employeeId: "" };
const URL_DEFAULTS = { ...FILTERS, page: "1", pageSize: "25" };

const STATES: Record<TechMessage["state"], { word: string; variant: DashboardBadgeVariant }> = {
  OPEN: { word: "Open", variant: "warning" },
  DONE: { word: "Done", variant: "success" },
  APPROVED: { word: "Approved", variant: "success" },
  REJECTED: { word: "Rejected", variant: "neutral" },
  NOTED: { word: "No answer needed", variant: "neutral" },
};
const KINDS = [
  { value: "HELP", label: "Calls for help" },
  { value: "MESSAGE", label: "Messages" },
  { value: "CHECK_IN", label: "On-call check-ins" },
  { value: "LOCATION_ACCESS", label: "Location access" },
  { value: "HOME_ADDRESS", label: "New home addresses" },
];

export function TechMessageState({ state }: Pick<TechMessage, "state">) {
  return <DashboardBadge variant={STATES[state].variant}>{STATES[state].word}</DashboardBadge>;
}

const sender = (message: TechMessage) => personCase(message.employee.name ?? "") || "Unknown technician";
const isRequest = (message: TechMessage) => message.kind === "HOME_ADDRESS" || message.kind === "LOCATION_ACCESS";
const shiftHref = (date: string) => `/hr/on-call-rotation?month=${date.slice(0, 7)}`;

/** Operations → Technician messages: what they send from the phone, to read and to answer. */
export function TechMessagesPage() {
  // On a link from another page the first render still reads the old address.
  return useUrlReady() ? <TechMessages /> : <ListSkeleton what="messages" look="records" heading filters={3} cols={6} />;
}

function TechMessages() {
  const isAdmin = useIsAdmin();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const selected = useUrlValue("message");
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const asked = Object.fromEntries(Object.keys(FILTERS).flatMap((key) => (url[key as keyof typeof FILTERS] ? [[key, url[key as keyof typeof FILTERS]]] : [])));
  const filtered = Object.keys(asked).length > 0;
  const { data, error, busy, reload } = useRecordData(JSON.stringify([asked, page, pageSize]), () => techMessagesApi.list({ ...asked, page, pageSize }));
  /** Another filter starts at the first page. */
  const filter = (patch: Partial<typeof FILTERS>) => setUrl({ ...patch, page: "1" });

  const columns: RecordColumn<TechMessage>[] = [
    {
      id: "what",
      header: "What",
      className: "w-[190px]",
      cell: (message) => (
        <button
          type="button"
          onClick={() => pushUrl({ message: message.id })}
          className={cn("text-left font-[510] underline decoration-[#52525B] underline-offset-2 hover:decoration-current", message.safety && message.state === "OPEN" && "text-[#FF6467]")}
        >
          {message.kindLabel}
        </button>
      ),
    },
    { id: "who", header: "Technician", className: "w-[160px]", cell: (message) => <RecordLink href={`/hr/employees/${message.employee.id}`}>{sender(message)}</RecordLink> },
    {
      id: "text",
      header: "Message",
      cell: (message) => {
        const text = message.address ?? [message.subject, message.text].filter(Boolean).join(": ");
        return text ? <span className="line-clamp-2">{text}</span> : null;
      },
    },
    {
      id: "about",
      header: "About",
      className: "w-[130px]",
      cell: (message) =>
        message.job ? (
          <RecordLink href={`/operations/work-orders/${message.job.id}`}>{message.job.code}</RecordLink>
        ) : message.shift ? (
          <RecordLink href={shiftHref(message.shift.date)}>Shift {formatYardDate(message.shift.date, { month: "short", day: "numeric" })}</RecordLink>
        ) : null,
    },
    { id: "sent", header: "Sent", className: "w-[150px]", cell: (message) => formatYardDateTime(message.sentAt) },
    {
      id: "state",
      header: "State",
      className: "w-[190px]",
      cell: (message) => (
        <>
          <TechMessageState state={message.state} />
          <div className="mt-1 text-[13px] text-[#A1A1AA]">
            {[message.replyCount && `${message.replyCount} answer${message.replyCount === 1 ? "" : "s"}`, message.handledBy && message.handledAt && `${personCase(message.handledBy)}, ${formatYardDate(message.handledAt)}`].filter(Boolean).join(" · ")}
          </div>
        </>
      ),
    },
  ];

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="font-sans">
        <h1 className="text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Technician messages{data?.open ? ` · ${data.open.toLocaleString("en-US")} open` : ""}</h1>
        <p className="mt-1 max-w-3xl text-[14px] leading-5 text-[#A1A1AA]">What technicians send from the phone. Nobody gets a text or a call about it, so look here often: open calls about safety are on top.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <RecordSearch label="Search message, person or job" value={url.q} onSearch={(q) => filter({ q })} />
        <RecordSelect
          label="Open or done"
          value={url.state}
          onChange={(state) => filter({ state })}
          options={[
            { value: "", label: "Open and done" },
            { value: "open", label: "Open" },
            { value: "done", label: "Done" },
          ]}
        />
        <RecordSelect label="Kind" value={url.kind} onChange={(kind) => filter({ kind })} options={[{ value: "", label: "All kinds" }, ...KINDS.filter((kind) => isAdmin || kind.value !== "HOME_ADDRESS")]} />
        <RecordSelect
          label="Technician"
          value={url.employeeId}
          onChange={(employeeId) => filter({ employeeId })}
          options={[
            { value: "", label: "All technicians" },
            ...(data?.people ?? []).map((person) => ({ value: person.id, label: personCase(person.name) })),
            ...(url.employeeId && !data?.people.some((person) => person.id === url.employeeId) ? [{ value: url.employeeId, label: "This technician" }] : []),
          ]}
        />
      </div>

      {!data ? (
        <DashboardPanel className="p-4">
          <RecordLoad what="messages" error={error} onRetry={reload} skeleton={<TableSkeleton what="messages" cols={6} bare />} />
        </DashboardPanel>
      ) : data.items.length ? (
        <div aria-busy={busy} className={cn("space-y-4", busy && "opacity-60")}>
          <DashboardPanel className="p-4">
            <RecordTable label="What technicians sent" columns={columns} rows={data.items} getKey={(message) => message.id} />
          </DashboardPanel>
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={data.total}
            onPageChange={(next) => setUrl({ page: String(next) })}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </div>
      ) : data.total ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : filtered ? (
        <RecordEmpty
          title={url.state === "open" && Object.keys(asked).length === 1 ? "Nothing is waiting for an answer" : "Nothing matches these filters"}
          action={{ label: "Show everything", onClick: () => filter(FILTERS) }}
        />
      ) : (
        <RecordEmpty
          title="Nothing from technicians yet"
          later={`Messages, calls for help, on-call check-ins and requests ${isAdmin ? "for a new home address or location access" : "for location access"} show here as soon as a technician sends one from the phone.`}
        />
      )}

      {selected ? <MessagePanel key={selected} id={selected} onClose={() => pushUrl({ message: "" })} onChanged={reload} /> : null}
    </div>
  );
}

/** Reads one, and answers it. */
function MessagePanel({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const loaded = useRecordData(id, () => techMessagesApi.one(id));
  const [saved, setSaved] = React.useState<TechMessageDetail | null>(null);
  const [text, setText] = React.useState("");
  const [missing, setMissing] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const message = saved ?? loaded.data;

  /** `need`: what to say when nothing is written; empty when nothing has to be. */
  async function act(step: (text: string) => Promise<{ data: TechMessageDetail }>, said: string, need = "") {
    const words = text.trim();
    if (need && !words) return setMissing(need);
    setBusy(true);
    try {
      setSaved((await step(words)).data);
      setText("");
      toastSuccess(said);
    } catch (err) {
      toastApiError(err);
      // Someone else was first: show what they did, and keep what is written here.
      const now = await techMessagesApi.one(id).catch(() => null);
      if (now) setSaved(now.data);
    } finally {
      setBusy(false);
      onChanged();
    }
  }

  const request = message ? isRequest(message) : false;
  const open = message?.state === "OPEN";
  return (
    <DashboardDrawer open onClose={onClose} title={message?.kindLabel ?? "Message"} widthClassName="max-w-lg">
      <div data-readable>
        {!message ? (
          <RecordLoad what="this message" error={loaded.error} onRetry={loaded.reload} />
        ) : (
          <div className="space-y-5 font-sans text-[14px] leading-5 text-[#E4E4E7]">
            <TechMessageState state={message.state} />
            <Facts
              items={[
                { label: "Technician", value: <RecordLink href={`/hr/employees/${message.employee.id}`}>{sender(message)}</RecordLink> },
                { label: "Sent", value: formatYardDateTime(message.sentAt) },
                { label: "Number", value: message.code },
                { label: "Job", value: message.job && <RecordLink href={`/operations/work-orders/${message.job.id}`}>{message.job.code}</RecordLink> },
                { label: "On-call shift", value: message.shift && <RecordLink href={shiftHref(message.shift.date)}>{formatYardDate(message.shift.date)}</RecordLink> },
                { label: "Subject", value: message.subject },
                { label: "New address", value: message.address },
                {
                  label: message.kind === "HOME_ADDRESS" ? "Pin" : "Place",
                  value: message.lat !== null && message.lng !== null && (
                    <a href={`https://www.google.com/maps?q=${message.lat},${message.lng}`} target="_blank" rel="noreferrer" className="underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
                      Open the map
                    </a>
                  ),
                },
              ]}
            />
            {message.text ? <p className="whitespace-pre-line break-words rounded-lg bg-[#18181B] p-3">{message.text}</p> : null}
            {message.photoUrl ? (
              <a href={assetUrl(message.photoUrl)} target="_blank" rel="noreferrer" className="block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={assetUrl(message.photoUrl)} alt="Photo sent with this call for help" className="max-h-80 rounded-lg" />
              </a>
            ) : null}
            {message.kind === "HOME_ADDRESS" ? (
              <p className="text-[#A1A1AA]">
                {open ? "Approved, this becomes the home" : "This is about the home"} that a clock-in from home is checked against. The home address on the employee record is a different field and does not change.
              </p>
            ) : null}
            {message.kind === "LOCATION_ACCESS" && open ? <p className="text-[#A1A1AA]">Approved, the technician is told to allow location for the app in the phone&apos;s settings. The office cannot switch it on from here.</p> : null}

            {message.replies.length ? (
              <section aria-label="Answers">
                <h3 className="font-[510]">Answers</h3>
                <ul className="mt-2 divide-y-[0.5px] divide-[#27272A]">
                  {message.replies.map((reply) => (
                    <li key={reply.id} className="py-2.5 last:pb-0">
                      <p className="whitespace-pre-line break-words">{reply.text}</p>
                      <p className="mt-0.5 text-[13px] text-[#A1A1AA]">
                        {personCase(reply.by)}, {formatYardDateTime(reply.at)}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {message.handledAt ? (
              <div>
                <p>
                  {STATES[message.state].word} by {personCase(message.handledBy ?? "") || "the office"}, {formatYardDateTime(message.handledAt)}
                </p>
                {message.note ? <p className="mt-1 whitespace-pre-line break-words text-[#A1A1AA]">{message.note}</p> : null}
              </div>
            ) : null}

            {request && !open ? null : (
              <div className="space-y-3">
                <DashboardTextAreaField
                  label={request ? "Note to the technician" : "Answer to the technician"}
                  value={text}
                  maxLength={1000}
                  error={missing}
                  onChange={(event) => {
                    setText(event.target.value);
                    setMissing("");
                  }}
                />
                <div className="flex flex-wrap gap-2">
                  {request ? (
                    <>
                      <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void act((note) => techMessagesApi.approve(id, note || undefined), "Approved. The technician is told")}>
                        Approve
                      </DashboardToolbarButton>
                      <DashboardToolbarButton disabled={busy} onClick={() => void act((reason) => techMessagesApi.reject(id, reason), "Rejected. The technician is told", "Write down why it is rejected.")}>
                        Reject
                      </DashboardToolbarButton>
                    </>
                  ) : (
                    <>
                      <DashboardToolbarButton
                        variant="primary"
                        disabled={busy}
                        onClick={() => void act((words) => techMessagesApi.reply(id, { text: words, expectedReplies: message.replies.length }), "Answer sent", "Write the answer first.")}
                      >
                        Send answer
                      </DashboardToolbarButton>
                      {open ? (
                        <DashboardToolbarButton disabled={busy} onClick={() => void act((note) => techMessagesApi.done(id, note || undefined), "Marked as done. The technician is told")}>
                          Mark as done
                        </DashboardToolbarButton>
                      ) : null}
                    </>
                  )}
                </div>
                <p className="text-[13px] text-[#A1A1AA]">
                  {request
                    ? "The technician reads the note on the phone. Rejecting needs one."
                    : open
                      ? "The technician reads it on the phone. An answer leaves this open until someone marks it as done; what is written above then goes with it as a note."
                      : "The technician reads it on the phone."}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </DashboardDrawer>
  );
}
