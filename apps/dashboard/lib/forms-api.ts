import { ApiClient } from "@dark-horse-safety/api-client";
import { api } from "@/lib/api";
import type { ApiData, ApiList } from "@/lib/crm-api";

export type QuestionKind = "text" | "choice" | "yesno" | "number" | "date" | "time" | "gps" | "photo" | "signature";
/** No url: the form names a picture the client's files don't hold. */
export type FormPhoto = { url: string | null };
export type FormAnswer = {
  text: string | null;
  photos: FormPhoto[];
  /** One of the form's problems is here. */
  problem?: true;
  /** The page of what the answer names (an asset's inspection). */
  href?: string;
};
export type FormItem = FormAnswer & { question: string; kind: QuestionKind; signer?: string | null; /** A No on a hazard list: shown in one line with the others. */ folded?: true };
export type FormSection = {
  title: string;
  /** A safety section that is normally filled in, with no answer at all. */
  nothing?: true;
  items: FormItem[];
  table?: { columns: Array<{ question: string; kind: QuestionKind; expected?: true }>; rows: FormAnswer[][] };
  blank: string[];
  /** Answers that did not come with the client's files: not the same as left blank. */
  notHeld: string[];
};

/** Where on the form: the section, and the question or the cell of its table (counted from 0). */
export type FormPlace = { section: number; item?: number; row?: number; column?: number; label: string };
export type FormProblem = { kind: "GAS" | "NO" | "SIGNATURE" | "ITEM" | "EMPTY"; text: string; places: FormPlace[] };

export type FiledForm = {
  id: string;
  number: string;
  name: string;
  source: "CLIENT_HISTORY" | "MOBILE";
  status: string | null;
  filedAt: string | null;
  filedTime: string | null;
  filedBy: { name: string; employeeId: string | null } | null;
  location: string | null;
  links: {
    workOrder: { id: string | null; code: string } | null;
    customer: { id: string | null; name: string } | null;
  };
  /** Forms from the phone app are approved or sent back there. */
  reviewHref: string | null;
  /** The page this record had before it could be opened here: an audit, a compliance document, an inspection. */
  pageHref: string | null;
  /** The few facts to read first; only the ones this form has. */
  summary: Array<{ label: string; value: string }>;
  problems: FormProblem[];
  sections: FormSection[];
  unused: string[];
};

export type FormLine = {
  id: string;
  number: string;
  name: string;
  source: FiledForm["source"];
  status: string;
  filedAt: string | null;
  filedBy: string | null;
  workOrderId: string | null;
  workOrderCode: string | null;
  customerName: string | null;
};

export type FormDecision = {
  id: string;
  code: string;
  state: "APPROVED" | "RETURNED";
  round: number;
  reason: string | null;
  decidedBy: string;
  decidedAt: string;
};

export const formsApi = {
  get: (id: string) => api.get<ApiData<FiledForm>>(`/forms/${encodeURIComponent(id)}`),
  /** What is wrong on a job's forms, by form id; forms without a problem are left out. */
  problems: (workOrderId: string) => api.get<ApiData<Record<string, string[]>>>(`/forms/problems${ApiClient.query({ workOrderId })}`),
  /** By number, code or id; or the newest one filed of a form. */
  find: (by: { number: string } | { form: string }) => api.get<ApiData<FormLine[]>>(`/forms/find${ApiClient.query(by)}`),
  /** `state`: RETURNED approves a form after all that is still with the technician. */
  approve: (id: string, state?: "RETURNED") => api.post<ApiData<FormDecision>>(`/forms/${encodeURIComponent(id)}/approve`, { expectedState: state }),
  /** Back to the technician, who is told why and sends it again. */
  returnForm: (id: string, reason: string) => api.post<ApiData<FormDecision>>(`/forms/${encodeURIComponent(id)}/return`, { reason }),
  list: (params: { customerId?: string; q?: string; page?: number; pageSize?: number }) =>
    api.get<ApiList<FormLine>>(`/forms${ApiClient.query(params)}`),
};
