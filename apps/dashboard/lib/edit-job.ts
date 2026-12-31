import type { CrmWorkOrderEdit } from "@/lib/crm-api";
import { addDaysYmd } from "./yard-time";

/** The fields of a work order as they stand in the form, for a new one and for one that is edited. */
export type JobFields = Pick<CrmWorkOrderEdit, "firstDay" | "startTime" | "lastDay" | "endTime" | "title" | "scope" | "poRequired" | "poNumber" | "poDate" | "highPriority"> & {
  customerId: string;
  locationId: string;
  contactId: string;
  jobTypes: string[];
  /** Names, as the job keeps them. */
  forms: string[];
};

export const NEW_JOB: JobFields = {
  customerId: "", locationId: "", contactId: "", firstDay: "", startTime: "", lastDay: "", endTime: "",
  title: "", scope: "", poRequired: false, poNumber: "", poDate: "", highPriority: false, jobTypes: [], forms: [],
};

/** A form's name as the job keeps it: in capitals, with single spaces. */
export const formName = (label: string) => label.trim().replace(/\s+/g, " ").toUpperCase();

export const jobFields = (job: CrmWorkOrderEdit): JobFields => ({
  customerId: job.customer.value,
  locationId: job.location?.value ?? "",
  contactId: job.contact?.value ?? "",
  firstDay: job.firstDay,
  startTime: job.startTime,
  lastDay: job.lastDay,
  endTime: job.endTime,
  title: job.title,
  scope: job.scope,
  poRequired: job.poRequired,
  poNumber: job.poNumber,
  poDate: job.poDate,
  highPriority: job.highPriority,
  jobTypes: job.category.split(";").map((type) => type.trim()).filter(Boolean),
  forms: job.forms.map((form) => form.formName),
});

const at = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** A new first day; a job over several days keeps its length. */
export const withFirstDay = (job: JobFields, firstDay: string): JobFields => ({
  ...job,
  firstDay,
  lastDay: job.lastDay && job.firstDay && firstDay ? addDaysYmd(job.lastDay, Math.round((at(firstDay) - at(job.firstDay)) / 86_400_000)) : job.lastDay,
});

/** As the server refuses it. */
export function endError({ firstDay, startTime, lastDay, endTime }: JobFields) {
  if (!firstDay) return null;
  const last = lastDay || firstDay;
  return last < firstDay || (last === firstDay && startTime && endTime && endTime < startTime) ? "The end is before the start" : null;
}

/** Only what changed. Days and hours belong together, so one of them sends them all. */
export function editBody(was: JobFields, now: JobFields): Record<string, unknown> {
  const changed = (...keys: (keyof JobFields)[]) => keys.some((key) => JSON.stringify(was[key]) !== JSON.stringify(now[key]));
  return {
    ...(changed("customerId") ? { customerId: now.customerId } : {}),
    ...(changed("locationId") ? { locationId: now.locationId || null } : {}),
    ...(changed("contactId") ? { contactId: now.contactId || null } : {}),
    ...(changed("firstDay", "startTime", "lastDay", "endTime")
      ? {
          serviceDate: now.firstDay,
          serviceEndDate: now.lastDay || null,
          scheduledStart: now.startTime ? `${now.firstDay}T${now.startTime}` : "",
          scheduledEnd: now.endTime ? `${now.lastDay || now.firstDay}T${now.endTime}` : "",
        }
      : {}),
    ...(changed("title") ? { title: now.title } : {}),
    ...(changed("jobTypes") ? { category: now.jobTypes.join("; ") } : {}),
    ...(changed("scope") ? { scope: now.scope } : {}),
    ...(changed("poRequired") ? { poRequired: now.poRequired } : {}),
    ...(changed("poNumber") ? { poNumber: now.poNumber } : {}),
    ...(changed("poDate") ? { poDate: now.poDate || null } : {}),
    ...(changed("highPriority") ? { highPriority: now.highPriority } : {}),
    ...(changed("forms") ? { requiredForms: now.forms } : {}),
  };
}

/** What a new job is made from: every field that is filled in. The PO answer is only sent when it is not the customer's own setting. */
export const newBody = (job: JobFields, customerNeedsPo: boolean) =>
  Object.fromEntries(Object.entries(editBody({ ...NEW_JOB, poRequired: customerNeedsPo }, job)).filter(([, value]) => value !== null && value !== ""));
