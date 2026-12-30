import type { CrmWorkOrderEdit } from "@/lib/crm-api";
import { addDaysYmd } from "./yard-time";

/** The fields of "Edit work order" as they stand in the dialog. */
export type JobFields = Pick<CrmWorkOrderEdit, "firstDay" | "startTime" | "lastDay" | "endTime" | "title" | "scope" | "poRequired" | "poNumber" | "poDate"> & {
  customerId: string;
  locationId: string;
  contactId: string;
  jobTypes: string[];
  /** Names, as the job keeps them. */
  forms: string[];
};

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
    ...(changed("forms") ? { requiredForms: now.forms } : {}),
  };
}
