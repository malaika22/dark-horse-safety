"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  DashboardFormGrid,
  DashboardSelectField,
  DashboardTextAreaField,
  DashboardTextField,
  DashboardToggle,
  cn,
  type DashboardSelectOption,
} from "@dark-horse-safety/ui";
import { crmApi } from "@/lib/crm-api";
import { useCrmLookups, lookupOptions } from "@/lib/use-crm-lookups";
import { toastApiError, toastSuccess, toastValidationError } from "@/lib/toast";
import { yardDateTimeLocal, yardDateTimeToIso } from "@/lib/yard-time";
import { FormSkeleton } from "@/features/loading/skeletons";
import { CrmFormPageShell } from "./crm-form-page-shell";
import { CrmDetailStateGate } from "./crm-states";
import { clearEmptied } from "@/lib/crm-ui";

type Attendee = { id: string; label: string; kind: "contact" | "user" };

function money(n: number) {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
}

function parseAttendees(raw: unknown): Attendee[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((a) => {
      if (!a || typeof a !== "object") return null;
      const row = a as Record<string, unknown>;
      const id = String(row.id ?? "");
      const label = String(row.label ?? "");
      if (!id || !label) return null;
      const kind = row.kind === "user" ? "user" : "contact";
      return { id, label, kind } as Attendee;
    })
    .filter((a): a is Attendee => Boolean(a));
}

/**
 * Log / Edit Sales Activity — Figma layout + live API.
 */
export function LogActivityFormPage({
  mode = "create",
  activityId,
}: {
  mode?: "create" | "edit";
  activityId?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isEdit = mode === "edit";
  const { lookups } = useCrmLookups({ includeLocations: false });
  const typeOptions = lookupOptions(lookups, "salesActivityTypes");
  const durationOptions = lookupOptions(lookups, "activityDurations");
  const outcomeOptions = lookupOptions(lookups, "activityOutcomes");

  const [submitting, setSubmitting] = React.useState(false);
  const [ready, setReady] = React.useState(!isEdit);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [customerOptions, setCustomerOptions] = React.useState<
    DashboardSelectOption[]
  >([]);
  const [contactOptions, setContactOptions] = React.useState<
    DashboardSelectOption[]
  >([]);
  const [locationOptions, setLocationOptions] = React.useState<
    DashboardSelectOption[]
  >([]);
  const [quoteOptions, setQuoteOptions] = React.useState<
    DashboardSelectOption[]
  >([]);
  const [attendeePool, setAttendeePool] = React.useState<Attendee[]>([]);
  const [addingAttendee, setAddingAttendee] = React.useState(false);
  const [sitesLoading, setSitesLoading] = React.useState(false);

  const [type, setType] = React.useState("");
  // Date & time is yard (Texas) wall time; an edit sends it only when changed, so date-only imports keep their day.
  const [activityAt, setActivityAt] = React.useState("");
  const loadedActivityAt = React.useRef("");
  const [sourceCustomer, setSourceCustomer] = React.useState("");
  const [sourceContact, setSourceContact] = React.useState("");
  const [subject, setSubject] = React.useState("");
  const [nextAction, setNextAction] = React.useState("");
  const [duration, setDuration] = React.useState("");
  const [customerId, setCustomerId] = React.useState(
    searchParams.get("customerId") ?? "",
  );
  // Links from a contact, location or quote prefill the new activity.
  const paramContactId = isEdit ? "" : searchParams.get("contactId") ?? "";
  const [contactId, setContactId] = React.useState(paramContactId);
  const [locationId, setLocationId] = React.useState(
    isEdit ? "" : searchParams.get("locationId") ?? "",
  );
  const [attendees, setAttendees] = React.useState<Attendee[]>([]);
  const [outcome, setOutcome] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [linkedQuoteId, setLinkedQuoteId] = React.useState(
    isEdit ? "" : searchParams.get("quoteId") ?? "",
  );
  const [createFollowUpTask, setCreateFollowUpTask] = React.useState(false);
  const [logExpense, setLogExpense] = React.useState(false);
  const skipContactClearRef = React.useRef(
    isEdit || Boolean(paramContactId || locationId || linkedQuoteId),
  );

  // A contact link without a customer: the contact's primary customer is the customer.
  React.useEffect(() => {
    if (!paramContactId || searchParams.get("customerId")) return;
    let cancelled = false;
    crmApi
      .getContact(paramContactId)
      .then((res) => {
        const cid = res.data.primaryCustomerId;
        if (cancelled || !cid) return;
        skipContactClearRef.current = true;
        setCustomerId(cid);
      })
      .catch(toastApiError);
    return () => {
      cancelled = true;
    };
  }, [paramContactId, searchParams]);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const customers = await crmApi.lookupCustomers();
        if (cancelled) return;
        setCustomerOptions(
          customers.data.map((c) => ({ value: c.id, label: c.name })),
        );
      } catch (err) {
        toastApiError(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    if (!isEdit || !activityId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await crmApi.getSalesActivity(activityId);
        if (cancelled) return;
        const a = res.data;
        skipContactClearRef.current = true;
        setType(a.type || "");
        loadedActivityAt.current = yardDateTimeLocal(a.activityAt);
        setActivityAt(loadedActivityAt.current);
        setSourceCustomer(a.customer ? "" : a.sourceCustomer ?? "");
        setSourceContact(a.contact ? "" : a.sourceContact ?? "");
        setSubject(a.subject ?? "");
        setNextAction(a.nextAction ?? "");
        setDuration(a.duration || "");
        setCustomerId(a.customer?.id ?? "");
        setContactId(a.contact?.id ?? "");
        setLocationId(a.locationId ?? a.location?.id ?? "");
        setAttendees(parseAttendees(a.attendees));
        setOutcome(a.outcome || "");
        setNotes(a.notes ?? "");
        setLinkedQuoteId(a.linkedQuoteId ?? a.linkedQuote?.id ?? "");
        setCreateFollowUpTask(Boolean(a.createFollowUpTask || a.followUpAt));
        setLogExpense(Boolean(a.logExpense));
        setReady(true);
      } catch (err) {
        // An empty form would overwrite the saved activity: show the error with a retry instead.
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "The activity could not be loaded.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isEdit, activityId, attempt]);

  React.useEffect(() => {
    let cancelled = false;
    if (!skipContactClearRef.current) {
      setContactId("");
      setLocationId("");
      setLinkedQuoteId("");
      setAttendees([]);
    } else {
      skipContactClearRef.current = false;
    }
    setContactOptions([]);
    setLocationOptions([]);
    setQuoteOptions([]);
    setAttendeePool([]);
    if (!customerId) return;

    setSitesLoading(true);
    (async () => {
      try {
        const [customer, locs, quotes, reps] = await Promise.all([
          crmApi.getCustomer(customerId),
          crmApi.lookupLocations(undefined, customerId),
          crmApi.listQuotes({
            customerId,
            pageSize: 50,
            sort: "createdAt",
            direction: "desc",
          }),
          crmApi.lookupReps(),
        ]);
        if (cancelled) return;

        const contacts = (customer.data.contacts ?? []).map((c) => ({
          value: c.id,
          label: c.fullName,
        }));
        setContactOptions(contacts);
        setLocationOptions(
          (locs.data ?? []).map((l) => ({
            value: l.id,
            label: l.name,
          })),
        );
        setQuoteOptions(
          (quotes.data.items ?? []).map((q) => ({
            value: q.id,
            label: `${q.quoteNumber} · ${money(Number(q.amount) || 0)}`,
          })),
        );

        const contactAttendees: Attendee[] = contacts.map((c) => ({
          id: c.value,
          label: c.label,
          kind: "contact",
        }));
        const userAttendees: Attendee[] = reps.data.map((r) => ({
          id: r.id,
          label:
            [r.firstName, r.lastName].filter(Boolean).join(" ").trim() ||
            r.email ||
            r.id,
          kind: "user" as const,
        }));
        setAttendeePool([...contactAttendees, ...userAttendees]);
      } catch (err) {
        toastApiError(err);
      } finally {
        if (!cancelled) setSitesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [customerId]);

  function addAttendee(id: string) {
    const found = attendeePool.find((a) => a.id === id);
    if (!found) return;
    setAttendees((prev) =>
      prev.some((a) => a.id === id) ? prev : [...prev, found],
    );
    setAddingAttendee(false);
  }

  function removeAttendee(id: string) {
    setAttendees((prev) => prev.filter((a) => a.id !== id));
  }

  async function handleSave(addAnother = false) {
    // Imported activities may have no customer record (only the typed name), no score and no notes: an edit keeps them.
    if (isEdit) {
      if (!type || !activityAt || (!customerId && !sourceCustomer)) {
        toastValidationError("Activity type, date and customer are required");
        return;
      }
    } else if (!customerId || !type || !activityAt || !outcome.trim() || !notes.trim()) {
      toastValidationError("Activity type, date, customer, outcome, and notes are required");
      return;
    }
    const activityIso = yardDateTimeToIso(activityAt);
    if (!activityIso) {
      toastValidationError("Enter a valid date and time");
      return;
    }
    setSubmitting(true);
    try {
      const body = {
        customerId: customerId || undefined,
        contactId: contactId || undefined,
        locationId: locationId || undefined,
        type,
        subject: subject.trim() || undefined,
        outcome: outcome.trim() || undefined,
        nextAction: nextAction.trim() || undefined,
        duration: duration || undefined,
        notes: notes.trim() || undefined,
        ...(isEdit && activityAt === loadedActivityAt.current ? {} : { activityAt: activityIso }),
        linkedQuoteId: linkedQuoteId || undefined,
        createFollowUpTask,
        logExpense,
        attendees: attendees.length ? attendees : [],
        ...(isEdit ? {} : { status: "COMPLETE" }),
      };

      if (isEdit && activityId) {
        await crmApi.updateSalesActivity(activityId, clearEmptied(body));
        toastSuccess("Activity updated");
        router.push(`/crm/sales/${activityId}`);
      } else {
        const created = await crmApi.createSalesActivity(body);
        toastSuccess("Activity logged");
        if (addAnother) {
          setType("");
          setActivityAt("");
          setSubject("");
          setNextAction("");
          setDuration("");
          setContactId("");
          setLocationId("");
          setAttendees([]);
          setOutcome("");
          setNotes("");
          setLinkedQuoteId("");
          setCreateFollowUpTask(false);
          setLogExpense(false);
          setAddingAttendee(false);
        } else if (logExpense && customerId) {
          const aid = created.data?.id;
          router.push(
            `/operations/expenses?customer=${customerId}&period=all&new=1${aid ? `&activityId=${encodeURIComponent(aid)}` : ""}`,
          );
        } else {
          router.push("/crm/sales");
        }
      }
    } catch (err) {
      toastApiError(err);
    } finally {
      setSubmitting(false);
    }
  }

  if (loadError) {
    return (
      <CrmDetailStateGate
        error={loadError}
        onRetry={() => {
          setLoadError(null);
          setAttempt((n) => n + 1);
        }}
      >
        {null}
      </CrmDetailStateGate>
    );
  }

  if (!ready) {
    return <FormSkeleton what="the activity" divided sections={[10]} />;
  }

  // Cancel goes back where the form was opened from: ?returnTo= (an app path), else the linked record.
  const returnTo = searchParams.get("returnTo") ?? "";
  const fromParam = (key: string, base: string) => {
    const id = searchParams.get(key);
    return id ? `${base}/${encodeURIComponent(id)}` : "";
  };
  const cancelHref =
    isEdit && activityId
      ? `/crm/sales/${activityId}`
      : (returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "") ||
        fromParam("customerId", "/crm/accounts") ||
        fromParam("contactId", "/crm/contacts") ||
        fromParam("quoteId", "/crm/quotes") ||
        "/crm/sales";
  const availableAttendees = attendeePool.filter(
    (a) => !attendees.some((x) => x.id === a.id),
  );

  return (
    <CrmFormPageShell
      cancelHref={cancelHref}
      submitLabel="Save"
      saveAndAddAnotherLabel="Save & Add Another"
      submitting={submitting}
      onSave={() => handleSave(false)}
      onSaveAndAddAnother={isEdit ? undefined : () => handleSave(true)}
      sections={[
        {
          title: "Activity Details",
          content: (
            <div className="space-y-5">
              <DashboardFormGrid className="gap-x-4 gap-y-5">
                <DashboardSelectField
                  label="Activity Type *"
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                  options={typeOptions}
                  placeholder="Select type"
                  emptyMessage="No activity types found"
                />
                <DashboardTextField
                  label="Date & Time (Central) *"
                  required
                  type="datetime-local"
                  value={activityAt}
                  onChange={(e) => setActivityAt(e.target.value)}
                />
              </DashboardFormGrid>

              <DashboardFormGrid className="gap-x-4 gap-y-5">
                <div className="space-y-1.5">
                  <DashboardSelectField
                    label="Duration"
                    value={duration}
                    onChange={(e) => setDuration(e.target.value)}
                    options={durationOptions}
                    placeholder="Select duration"
                    emptyMessage="No durations found"
                  />
                  <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                    Options:{" "}
                    {durationOptions.length
                      ? durationOptions.map((o) => o.label).join(" · ")
                      : "15 min · 30 min · 45 min · 1 hr · 1.5 hr · 2 hr+"}
                    .
                  </p>
                </div>
                <div className="space-y-1.5">
                  <DashboardSelectField
                    label={sourceCustomer ? "Customer" : "Customer *"}
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    options={customerOptions}
                    placeholder="Select customer"
                    emptyMessage="No customers found"
                  />
                  {sourceCustomer && !customerId ? (
                    <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                      Typed on the call log: {sourceCustomer} (no customer record). Pick one to link it.
                    </p>
                  ) : null}
                </div>
              </DashboardFormGrid>

              <DashboardFormGrid className="gap-x-4 gap-y-5">
                <DashboardTextField
                  label="Subject"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Intro, follow up, quote…"
                />
                <DashboardTextField
                  label="Next Step"
                  value={nextAction}
                  onChange={(e) => setNextAction(e.target.value)}
                  placeholder="Setup meeting, email info…"
                />
              </DashboardFormGrid>

              <DashboardFormGrid className="gap-x-4 gap-y-5">
                <div className="space-y-1.5">
                  <DashboardSelectField
                    label="Contact"
                    value={contactId}
                    onChange={(e) => setContactId(e.target.value)}
                    options={contactOptions}
                    placeholder={
                      customerId ? "Select contact" : "Select customer first"
                    }
                    emptyMessage="No contacts for this customer"
                  />
                  {sourceContact && !contactId ? (
                    <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                      Typed on the call log: {sourceContact} (no contact record).
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <DashboardSelectField
                    label="Location"
                    value={locationId}
                    onChange={(e) => setLocationId(e.target.value)}
                    options={locationOptions}
                    loading={sitesLoading}
                    placeholder={
                      customerId ? "Select location" : "Select customer first"
                    }
                    emptyMessage="No locations for this customer"
                  />
                  <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                    This customer&apos;s locations only.
                  </p>
                </div>
              </DashboardFormGrid>

              <div className="space-y-2">
                  <span className="font-sans text-[12px] uppercase text-[#A1A1AA] md:text-[13px]">
                    Attendees
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {attendees.map((a) => (
                      <span
                        key={a.id}
                        className="inline-flex items-center gap-1.5 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2.5 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]"
                      >
                        {a.label}
                        <button
                          type="button"
                          aria-label={`Remove ${a.label}`}
                          onClick={() => removeAttendee(a.id)}
                          className="text-[#A1A1AA] hover:text-[#E4E4E7]"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    <button
                      type="button"
                      onClick={() => setAddingAttendee((v) => !v)}
                      disabled={!customerId}
                      className="inline-flex items-center rounded-md border-[0.5px] border-dashed border-[#27272A] px-2.5 py-1.5 font-sans text-[12px] uppercase text-[#A1A1AA] hover:border-[#3F3F46] hover:text-[#E4E4E7] disabled:opacity-40"
                    >
                      + Add attendee
                    </button>
                  </div>
                  {addingAttendee ? (
                    <div className="flex flex-wrap gap-2">
                      {availableAttendees.length ? (
                        availableAttendees.map((a) => (
                          <button
                            key={`${a.kind}-${a.id}`}
                            type="button"
                            onClick={() => addAttendee(a.id)}
                            className="rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-2.5 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#27272A]"
                          >
                            {a.label}
                            <span className="ml-1 text-[#A1A1AA]">
                              · {a.kind === "user" ? "DH" : "Customer"}
                            </span>
                          </button>
                        ))
                      ) : (
                        <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                          No more attendees available for this customer.
                        </p>
                      )}
                    </div>
                  ) : null}
                  <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                    Shown for meetings. Add anyone from this customer or Dark
                    Horse who was present.
                  </p>
                </div>

              <DashboardFormGrid className="gap-x-4 gap-y-5">
                <DashboardSelectField
                  label={isEdit ? "Outcome" : "Outcome *"}
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                  options={outcomeOptions}
                  placeholder="Select outcome"
                  emptyMessage="No outcomes found"
                />
                <DashboardTextAreaField
                  label={isEdit ? "Notes" : "Notes *"}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value.slice(0, 2000))}
                  placeholder="Discussed Q4 pricing…"
                  rows={4}
                />
              </DashboardFormGrid>

              <DashboardFormGrid className="gap-x-4 gap-y-5">
                <DashboardSelectField
                  label="Linked Quote"
                  value={linkedQuoteId}
                  onChange={(e) => setLinkedQuoteId(e.target.value)}
                  options={quoteOptions}
                  placeholder={
                    customerId ? "Select quote" : "Select customer first"
                  }
                  emptyMessage="No quotes for this customer"
                />
                <DashboardToggle
                  label="Create Follow-up Task"
                  checked={createFollowUpTask}
                  onCheckedChange={setCreateFollowUpTask}
                />
              </DashboardFormGrid>

              <div className={cn("max-w-md")}>
                <DashboardToggle
                  label="Log Expense"
                  checked={logExpense}
                  onCheckedChange={setLogExpense}
                />
              </div>
            </div>
          ),
        },
      ]}
    />
  );
}
