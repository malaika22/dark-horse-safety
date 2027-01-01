import { ApiClient } from "@dark-horse-safety/api-client";
import { api } from "@/lib/api";
import type { ApiData, CrmChoice } from "@/lib/crm-api";

/** From `calibration` on: only what is filed in the app; `other` is a form of the office's own, from no ready template. */
export type FormKind = "jsa" | "permit" | "air" | "site" | "submittal" | "calibration" | "rental" | "stop-card" | "incident" | "other";
/** `action`: an item on it is out of service, needs repair or service, or failed. `expiring`: expired or due in 30 days. `mismatch`: no job of ours. */
export type FormProblem = "waiting" | "action" | "expiring" | "mismatch" | "not-completed";
/** A date on the form: `30`, `60` and `90` are due within so many days. A permit: `active` runs now, `ending` runs out within 24 hours. */
export type FormDue = "expired" | "30" | "60" | "90" | "active" | "ending";

export type FiledSafetyForm = {
  kind: FormKind;
  number: string;
  /** The form's own name: "HOT WORK PERMIT". */
  type: string;
  status: string;
  /** YYYY-MM-DD. */
  date: string;
  /** "AT 08:30 AM", when the form has it. */
  time: string;
  location: string;
  /** What the work or the permit is for. */
  job: string;
  /** As written on the form: "03/2026 · EXPIRATION DATE"; how long a permit holds. */
  expiry: string;
  /** "EXPIRES IN 3H 10M", on a permit in its last 24 hours. */
  expiresIn: string;
  hazards: number;
  reviewer: string;
  /** WO APPROVER: that person approved the job, not the form. */
  reviewerMeta: string;
  source: string;
  problems: FormProblem[];
  due: FormDue[];
  workOrder: { id: string | null; code: string } | null;
  customer: { id: string | null; name: string } | null;
  person: { id: string | null; name: string } | null;
  /** Where it opens. */
  href: string;
};

export type FiledFormsList = {
  items: FiledSafetyForm[];
  total: number;
  /** What each filter would give with the other filters as they are. */
  choices: Record<"kind" | "type" | "status" | "problem" | "due" | "customer" | "person" | "reviewer", CrmChoice[]>;
  /** Whatever the filters. */
  summary: { all: number; waiting: number; action: number; expired: number; dueSoon: number; noJob: number; unknownJob: number; notCompleted: number };
};

export type FiledFormsQuery = Partial<Record<"q" | "kind" | "type" | "status" | "customer" | "person" | "reviewer" | "wo" | "from" | "to" | "sort", string>> & {
  problem?: FormProblem;
  due?: FormDue;
  direction?: "asc" | "desc";
};

export const filedFormsApi = {
  list: (params: FiledFormsQuery & { page: number; pageSize: number }) => api.get<ApiData<FiledFormsList>>(`/safety/filed-forms${ApiClient.query(params)}`),
  /** The whole list with its filters. */
  export: (params: FiledFormsQuery) => api.get<ApiData<{ csv: string; filename: string }>>(`/safety/filed-forms/export${ApiClient.query(params)}`),
};
