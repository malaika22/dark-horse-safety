import { personCase, sentenceCase } from "@dark-horse-safety/ui";
import { crmApi, type CrmWorkOrderEdit, type CrmWorkOrderFormOptions, type CrmWorkOrderPickerOption } from "@/lib/crm-api";
import { copiedCrew, copiedForms, copiedJobTypes, copiedTimes } from "@/lib/copy-job";
import { NEW_JOB, jobFields, type JobFields } from "@/lib/edit-job";
import { fleetApi, type FleetTruckChoice } from "@/lib/fleet-api";
import { yardTodayYmd } from "@/lib/yard-time";

type Option = CrmWorkOrderPickerOption;

/** What the address asks for: a job to edit, or what a new one starts from. */
export type JobFormAsked = { editId?: string; copyId?: string; quoteId?: string; customerId?: string; locationId?: string };

/** The work order form as it opens. */
export type JobFormStart = {
  /** The job that is edited, and where its people and trucks are changed. */
  job: (CrmWorkOrderEdit & { dispatchHref: string }) | null;
  options: CrmWorkOrderFormOptions;
  trucks: FleetTruckChoice[];
  fields: JobFields;
  customer: Option | null;
  location: Option | null;
  contact: Option | null;
  quote: Option | null;
  crew: Option[];
  /** The truck of each of them, by technician. */
  truckOf: Record<string, string>;
  /** Where the form was filled in from. */
  from: string | null;
  /** What the record it is filled in from has, and the form could not take over. */
  leftOut: string[];
};

const one = async (kind: "customer" | "location" | "contact" | "quote" | "technician", id?: string | null, customerId?: string) =>
  id ? ((await crmApi.workOrderFormSearch({ kind, id, customerId })).data[0] ?? null) : null;

/** The customer's site when there is only one: nothing to choose then. With more, a guess could send people to the wrong one. */
export async function onlySite(customerId: string) {
  const { data: sites } = await crmApi.workOrderFormSearch({ kind: "location", customerId });
  return sites.length === 1 ? sites[0]! : null;
}

/** Reads everything the form needs. Whatever can't be read fails the whole form, so it never opens looking complete. */
export async function startJobForm(asked: JobFormAsked): Promise<{ data: JobFormStart }> {
  const [{ data: options }, trucks] = await Promise.all([crmApi.workOrderFormOptions(), asked.editId ? [] : fleetApi.truckChoices().then((res) => res.data.items)]);
  const blank: JobFormStart = {
    job: null, options, trucks, fields: NEW_JOB, customer: null, location: null, contact: null, quote: null, crew: [], truckOf: {}, from: null, leftOut: [],
  };
  if (asked.editId) return { data: await edited(blank, asked.editId) };
  if (asked.copyId) return { data: await copied(blank, asked.copyId) };
  if (asked.quoteId) return { data: await fromQuote(blank, asked.quoteId) };

  const location = await one("location", asked.locationId);
  const customer = await one("customer", asked.customerId || location?.customerId);
  const fits = location && location.customerId === customer?.value;
  return {
    data: {
      ...blank,
      customer,
      location: fits ? location : customer && (await onlySite(customer.value)),
      fields: { ...NEW_JOB, poRequired: Boolean(customer?.requiresPo) },
      leftOut: [...(asked.customerId && !customer ? ["the customer"] : []), ...(asked.locationId && !fits ? ["the site"] : [])],
    },
  };
}

async function edited(blank: JobFormStart, id: string): Promise<JobFormStart> {
  const [{ data: job }, { data: packet }] = await Promise.all([crmApi.getWorkOrderEdit(id), crmApi.getWorkOrderPacket(id)]);
  return { ...blank, job: { ...job, dispatchHref: packet.assignHref }, fields: jobFields(job), customer: job.customer, location: job.location, contact: job.contact };
}

/** A quote that can't be used stops here with the reason: a job without it is never made in its place. */
async function fromQuote(blank: JobFormStart, id: string): Promise<JobFormStart> {
  const [quote, { data: words }] = await Promise.all([one("quote", id), crmApi.getQuote(id)]);
  if (!quote) throw new Error("That quote is deleted, so it can't become a work order.");
  const [customer, contact] = await Promise.all([one("customer", quote.customerId), one("contact", quote.contactId, quote.customerId)]);
  if (!customer) throw new Error(`The customer of quote ${quote.label} is no longer on the list, so it can't become a work order.`);
  // What the client wrote the quote for, in their own words.
  const scope = words.clientForm?.jobInformation?.trim() ?? "";
  return {
    ...blank,
    quote,
    customer,
    contact,
    location: await onlySite(customer.value),
    fields: { ...NEW_JOB, poRequired: Boolean(customer.requiresPo), poNumber: quote.poNumber ?? "", scope: /^(n\/a|none)\b/i.test(scope) ? "" : scope },
    from: `quote ${quote.label}`,
    leftOut: quote.contactId && !contact ? ["the contact"] : [],
  };
}

/** Another job's details to start from, all of them to be changed. What belongs to that one job stays there: its quote, PO number, filed forms and booked time. */
async function copied(blank: JobFormStart, id: string): Promise<JobFormStart> {
  const [{ data: job }, { data: packet }] = await Promise.all([crmApi.getWorkOrder(id), crmApi.getWorkOrderPacket(id)]);
  const members = copiedCrew(packet.crew);
  const [customer, location, contact, people] = await Promise.all([
    one("customer", packet.customer.id),
    one("location", packet.location?.id, packet.customer.id),
    one("contact", packet.contactId, packet.customer.id),
    Promise.all(members.map((member) => one("technician", member.id))),
  ]);
  const inFleet = new Set(blank.trucks.map((truck) => truck.name));
  const crew = people.flatMap((person) => person ?? []);
  const staying = members.filter((_, index) => people[index]);
  const { forms, gone } = copiedForms(packet.requiredForms, blank.options.requiredForms);
  const customerNeedsPo = Boolean(customer?.requiresPo);
  return {
    ...blank,
    customer,
    location: customer && location,
    contact: customer && contact,
    crew,
    truckOf: Object.fromEntries(staying.map(({ id: person, truck }) => [person, inFleet.has(truck) ? truck : ""])),
    fields: {
      ...NEW_JOB,
      ...copiedTimes(job, yardTodayYmd()),
      title: packet.imported ? "" : (job.title ?? ""),
      scope: packet.scope ?? "",
      highPriority: Boolean(packet.highPriority),
      poRequired: packet.imported ? customerNeedsPo : packet.po.required,
      jobTypes: copiedJobTypes(packet.jobInfo.jobType, blank.options.jobTypes.map((type) => type.value)),
      forms,
    },
    from: packet.code,
    leftOut: [
      ...(customer ? [] : ["the customer"]),
      ...(packet.location && !(customer && location) ? ["the site"] : []),
      ...(packet.contactId && !(customer && contact) ? ["the contact"] : []),
      ...members.flatMap((member, index) => (people[index] ? [] : personCase(packet.crew.find((person) => person.id === member.id)?.name ?? "a technician"))),
      ...staying.flatMap(({ truck }) => (truck && !inFleet.has(truck) ? `truck ${truck}` : [])),
      ...gone.map((name) => `the form ${sentenceCase(name)}`),
    ],
  };
}
