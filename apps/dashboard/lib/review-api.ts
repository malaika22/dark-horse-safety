import { ApiClient } from "@dark-horse-safety/api-client";
import { api } from "@/lib/api";
import type { ApiData } from "@/lib/crm-api";

/** `correction`: a form the office returned at least once. `request`: a technician asks for a form that was not on the job. */
export type ReviewKind = "form" | "correction" | "closeout" | "ticket" | "request";
/** `returned`: the technician has to answer first. */
export type ReviewState = "waiting" | "held" | "returned" | "approved" | "denied";

export type ReviewItem = {
  kind: ReviewKind;
  id: string;
  state: ReviewState;
  /** The number of the form, ticket or request; a closeout goes by its job. */
  code: string | null;
  what: string | null;
  round: number | null;
  urgency: "LOW" | "MEDIUM" | "HIGH" | null;
  workStopped: boolean;
  /** What the technician wrote with it. */
  note: string | null;
  /** What the office wrote last; on a form sent again, why it was returned. */
  reason: string | null;
  /** What the checks found on a closeout. */
  flags: string[];
  decidedBy: string | null;
  decidedAt: string | null;
  sentAt: string;
  /** Since when it is in this state. */
  since: string;
  person: { id: string | null; name: string } | null;
  job: { id: string; code: string } | null;
  customer: { id: string | null; name: string } | null;
};

export type ReviewList = {
  items: ReviewItem[];
  total: number;
  /** Whatever the filters: the number in the menu, and what the office put aside. */
  waiting: number;
  held: number;
  types: Array<{ value: ReviewKind; n: number }>;
  states: Array<{ value: ReviewState | "all"; n: number }>;
  /** Only on a list of closeouts: about all of them, not one page. */
  closeouts: { flags: number; clockInMiles: number | null } | null;
};

export type ReviewFilters = { q?: string; type?: string; state?: string };

/** A technician's request for a form that was not on the job. */
export type FormRequest = {
  id: string;
  code: string;
  status: "PENDING" | "NEEDS_INFO" | "APPROVED" | "FORM_ADDED" | "DENIED";
  formRequested: string;
  /** The form the technician picked, or the one that was added. `live`: published, so it can be added. */
  form: { id: string; title: string; live: boolean } | null;
  urgency: NonNullable<ReviewItem["urgency"]>;
  workStopped: boolean;
  /** When the added form has to be in; before the decision, what fits the request. */
  stage: "BEFORE_WORK" | "BEFORE_CLOSEOUT";
  reasonShort: string;
  reason: string;
  rule: string;
  reviewer: string | null;
  technician: { id: string | null; name: string };
  job: { id: string; code: string } | null;
  customer: { id: string | null; name: string };
  location: string | null;
  sentAt: string;
  history: Array<{ when: string | null; text: string; url: string | null }>;
  can: { approve: boolean; deny: boolean; ask: boolean };
};

const request = (id: string) => `/operations/additional-form-requests/${encodeURIComponent(id)}`;

export const reviewApi = {
  list: (params: ReviewFilters & { page: number; pageSize: number }) => api.get<ApiData<ReviewList>>(`/operations/review${ApiClient.query(params)}`),
  waiting: () => api.get<ApiData<{ count: number }>>("/operations/review/waiting"),
  /** The whole list with its filters. */
  export: (params: ReviewFilters) => api.get<ApiData<{ csv: string; filename: string }>>(`/operations/review/export${ApiClient.query(params)}`),
  request: (id: string) => api.get<ApiData<FormRequest>>(request(id)),
  /** From then on the job needs that form. */
  approveRequest: (id: string, body: { formId: string; stage: FormRequest["stage"]; note?: string }) => api.post<ApiData<FormRequest>>(`${request(id)}/approve`, body),
  denyRequest: (id: string, reason: string) => api.post<ApiData<FormRequest>>(`${request(id)}/deny`, { reason }),
  askRequest: (id: string, message: string) => api.post<ApiData<FormRequest>>(`${request(id)}/more-info`, { message }),
};
