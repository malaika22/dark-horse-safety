"use client";

import * as React from "react";
import { DashboardPanel, personCase } from "@dark-horse-safety/ui";
import { techMessageHref, techMessagesApi, techMessagesOfHref } from "@/lib/tech-messages-api";
import { formatYardDateTime } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordLink, RecordPanel, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { TechMessageState } from "./tech-messages-page";

/** On the job page: the calls for help that nobody has handled yet. Nothing when there are none. */
export function OpenHelpCalls({ workOrderId }: { workOrderId: string }) {
  return useCanManage() ? <HelpCalls workOrderId={workOrderId} /> : null;
}

function HelpCalls({ workOrderId }: { workOrderId: string }) {
  const { data, error, reload } = useRecordData(workOrderId, () => techMessagesApi.list({ workOrderId, kind: "HELP", state: "open", pageSize: 100 }));
  if (!data && !error) return null;
  if (!data) {
    return (
      <DashboardPanel>
        <RecordLoad what="calls for help" error={error} onRetry={reload} />
      </DashboardPanel>
    );
  }
  if (!data.items.length) return null;
  return (
    <DashboardPanel className="border-[#7F1D1D] p-4">
      <h2 className="font-sans text-[14px] font-[510] leading-5 text-[#FF6467]">{data.total === 1 ? "A technician asked for help" : `${data.total} open calls for help`}</h2>
      <ul className="mt-3 space-y-2 font-sans text-[14px] leading-5 text-[#E4E4E7]">
        {data.items.map((call) => (
          <li key={call.id} className="break-words">
            <RecordLink href={techMessageHref(call.id)}>{call.kindLabel}</RecordLink>
            {call.text ? ` · ${call.text}` : null}
            <span className="text-[#A1A1AA]">
              {" "}
              · {personCase(call.employee.name ?? "") || "Unknown technician"}, {formatYardDateTime(call.sentAt)}
              {call.replyCount ? " · answered, not marked as done" : null}
            </span>
          </li>
        ))}
      </ul>
    </DashboardPanel>
  );
}

/** On an employee's Overview: the latest things this person sent from the phone. Nothing when there are none. */
export function SentFromPhone({ employeeId }: { employeeId: string }) {
  return useCanManage() ? <Sent employeeId={employeeId} /> : null;
}

function Sent({ employeeId }: { employeeId: string }) {
  const { data, error, reload } = useRecordData(employeeId, () => techMessagesApi.list({ employeeId, pageSize: 5 }));
  if (!data && !error) return null;
  if (data && !data.items.length) return null;
  return (
    <RecordPanel title={data ? `Sent from the phone · ${data.total}` : "Sent from the phone"} icon="document">
      {data ? (
        <>
          <RecordRows
            items={data.items}
            getKey={(message) => message.id}
            render={(message) => (
              <RelatedRow
                title={<RecordLink href={techMessageHref(message.id)}>{message.kindLabel}</RecordLink>}
                meta={[formatYardDateTime(message.sentAt), message.job?.code, message.text]}
                trailing={<TechMessageState state={message.state} />}
              />
            )}
          />
          {data.total > data.items.length ? (
            <RecordLink href={techMessagesOfHref(employeeId)} className="mt-3 inline-block font-sans text-[13px] text-[#A1A1AA]">
              See all {data.total}
            </RecordLink>
          ) : null}
        </>
      ) : (
        <RecordLoad what="messages" error={error} onRetry={reload} />
      )}
    </RecordPanel>
  );
}
