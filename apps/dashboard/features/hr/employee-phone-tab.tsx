"use client";

import * as React from "react";
import { hrApi, type HrPhoneApp } from "@/lib/hr-api";
import { techMessageHref } from "@/lib/tech-messages-api";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { Loaded } from "@/features/hr/employee-tabs";
import { EmptyLine, Facts, MapLink, RecordLink, RecordPanel, RelatedList, RelatedRow } from "@/features/records/record-parts";

const PLACE = { CLOCK_IN: "Clocked in", CLOCK_OUT: "Clocked out", CHECK_IN: "On-call check-in" };
const STATUS: Record<string, string> = { PENDING_REVIEW: "Waiting for you", SENT: "Waiting for you", APPROVED: "Approved", REJECTED: "Rejected", DENIED: "Rejected" };
const PERMISSION: Record<string, string> = { ALWAYS: "Location always allowed", WHILE_USING: "Location allowed while using the app", DENIED: "Location turned off" };
const PLATFORM: Record<string, string> = { ios: "iPhone", android: "Android" };

const point = (lat: number, lng: number) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

/** The address, as a link to the map when the phone sent a pin. */
function Address({ address, lat, lng }: { address: string | null; lat: number | null; lng: number | null }) {
  if (lat == null || lng == null) return <span className="normal-case">{address}</span>;
  return (
    <MapLink lat={lat} lng={lng}>
      <span className="normal-case">{address ?? point(lat, lng)}</span>
    </MapLink>
  );
}

const decided = (r: { decidedAt: string | null; decidedBy: string | null; note: string | null }) =>
  r.decidedAt ? `${formatYardDateTime(r.decidedAt)}${r.decidedBy ? ` by ${r.decidedBy}` : ""}${r.note ? `: ${r.note}` : ""}` : null;

function Phone({ data }: { data: HrPhoneApp }) {
  const { login, home } = data;
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <div className="min-w-0 space-y-4">
        <RecordPanel title="Sign-up · admins only" icon="clipboard">
          {login ? (
            <Facts
              items={[
                { label: "Name on the login", value: login.name },
                { label: "Email", value: login.email && <span className="normal-case">{login.email}</span> },
                { label: "Mobile number for sign-in", value: login.phone },
                { label: login.signUp ? "Signed up" : "Login made by the office", value: formatYardDateTime(login.madeAt) },
                { label: "Approved", value: login.signUp && `${formatYardDateTime(login.signUp.approvedAt)} by ${login.signUp.approvedBy}` },
                { label: "Last sign-in", value: login.lastSignInAt ? formatYardDateTime(login.lastSignInAt) : "None recorded" },
                { label: "Phone app", value: data.phoneApp ? "Allowed" : "Turned off" },
                { label: "Notifications", value: data.notificationsEnabled == null ? null : data.notificationsEnabled ? "On" : "Turned off by the technician" },
                { label: "Sync", value: data.sync && (data.sync.auto ? `Automatic, every ${data.sync.everyMinutes} min` : "Only by hand") },
                { label: "Default reason for non-billable time", value: data.nonBillableReason && <span className="normal-case">{data.nonBillableReason}</span> },
              ]}
            />
          ) : (
            <EmptyLine>This person has no login yet. Give one in the Access tab.</EmptyLine>
          )}
        </RecordPanel>
        <RecordPanel title="Home location" icon="lightning">
          {home ? (
            <Facts
              items={[
                { label: "Address", value: <Address {...home} /> },
                { label: "Map pin", value: home.lat != null && home.lng != null ? point(home.lat, home.lng) : "None: the address was typed by hand" },
                { label: "In use since", value: home.setAt && formatYardDateTime(home.setAt) },
              ]}
            />
          ) : (
            <EmptyLine>Not set in the phone app yet</EmptyLine>
          )}
        </RecordPanel>
        <RelatedList
          title="Home address changes"
          icon="document"
          items={data.homeRequests}
          getKey={(r) => r.id}
          render={(r) => (
            <RelatedRow
              title={<Address {...r} />}
              meta={[`Sent ${formatYardDateTime(r.sentAt)}`, r.reason, decided(r)]}
              trailing={<RecordLink href={techMessageHref(r.id)}>{STATUS[r.status] ?? r.status}</RecordLink>}
            />
          )}
        />
        <RelatedList
          title="Location access requests"
          icon="document"
          items={data.accessRequests}
          getKey={(r) => r.id}
          render={(r) => (
            <RelatedRow
              title={r.text || "No note"}
              meta={[`Sent ${formatYardDateTime(r.sentAt)}`, decided(r)]}
              trailing={<RecordLink href={techMessageHref(r.id)}>{STATUS[r.status] ?? r.status}</RecordLink>}
            />
          )}
        />
        <RelatedList
          title="Phones"
          icon="sync"
          empty="No phone has signed in yet"
          items={data.phones}
          getKey={(p) => p.id}
          render={(p) => (
            <RelatedRow
              title={PLATFORM[p.platform] ?? p.platform}
              meta={[
                p.locationPermission ? (PERMISSION[p.locationPermission] ?? p.locationPermission) : "Location permission not sent",
                p.appVersion && `App ${p.appVersion}`,
                `First seen ${formatYardDate(p.firstSeenAt)}`,
              ]}
              trailing={`Last seen ${formatYardDateTime(p.lastSeenAt)}`}
            />
          )}
        />
      </div>
      <div className="min-w-0 space-y-4">
        <RelatedList
          title="Places sent from the phone"
          icon="cycle"
          first={10}
          empty="No places yet. Each clock-in, clock-out and on-call check-in with a location shows here."
          items={data.places}
          getKey={(place) => place.id}
          render={(place) => (
            <RelatedRow
              title={
                place.timeEntryId ? <RecordLink href={`/hr/time-entries/${place.timeEntryId}`}>{PLACE[place.kind]}</RecordLink> : PLACE[place.kind]
              }
              meta={[
                place.at ? formatYardDateTime(place.at) : formatYardDate(place.day),
                place.job,
                place.site,
                place.distanceMi == null ? null : `${place.distanceMi} mi from the job site`,
                place.flagged && "GPS flag open",
              ]}
              trailing={<MapLink lat={place.lat} lng={place.lng}>{point(place.lat, place.lng)}</MapLink>}
            />
          )}
        />
        {data.morePlaces ? <EmptyLine>Only the newest places are shown. Older ones are on the time entries.</EmptyLine> : null}
      </div>
    </div>
  );
}

/** What the technician entered and sent in the phone app. Render for admins only: the API refuses everyone else. */
export function PhoneTab({ employeeId }: { employeeId: string }) {
  const load = React.useCallback(() => hrApi.employeePhoneApp(employeeId), [employeeId]);
  return (
    <Loaded load={load} what="Phone app data">
      {(data) => <Phone data={data} />}
    </Loaded>
  );
}
