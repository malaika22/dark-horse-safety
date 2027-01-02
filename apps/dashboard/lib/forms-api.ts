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

export type FormRoundDecision = { decision: "APPROVED" | "RETURNED"; reason: string | null; /** The titles of the sections a return names. */ sections: string[]; decidedBy: string; decidedAt: string };
export type FormReview = {
  state: "WAITING" | "APPROVED" | "RETURNED";
  /** The newest round; a decision is always about this one. */
  round: number;
  reason: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  /** False: this form needs no approval, and nobody returned it. */
  needed?: boolean;
  /** Why it can't be returned, in words; null when it can. */
  returnBlocked: string | null;
  /** Newest first. */
  rounds: Array<{ round: number; sentAt: string | null; decisions: FormRoundDecision[] }>;
  /** The sections a return can name. */
  parts: Array<{ key: string; title: string }>;
};
export type FormChange = { section: string; question: string; kind: QuestionKind; before: FormAnswer; after: FormAnswer };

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
  /** When it was filled in, if that was not when it was sent, and where the phone was; of the client's forms only the place, when it was kept. */
  filledIn?: {
    at: string | null;
    place: { lat: number; lng: number; milesFromSite: number | null } | null;
    /** What the technician wrote when sending it again. */
    note?: string | null;
    /** Where it was sent from, when that was not where it was filled in. */
    sentFrom?: { lat: number; lng: number } | null;
  } | null;
  links: {
    workOrder: { id: string | null; code: string } | null;
    customer: { id: string | null; name: string } | null;
  };
  /** Where the office stands on a form filed in the app; null on the client's forms. */
  review: FormReview | null;
  /** The version of the form it was filled in on, the newest one now, and the form's name then if that was another. Null on the client's forms. */
  version?: { formId: string; filed: string; newest: string; title: string | null } | null;
  /** The round these answers are from. */
  round: number | null;
  /** The answers that differ from the round before; null on the first round. */
  changes: FormChange[] | null;
  /** Where an approved permit is extended. */
  extendHref: string | null;
  /** The page this record had before it could be opened here: an audit, a compliance document, an inspection, a stop card, an incident. */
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
  /** `round`: an earlier round of a form filed in the app. */
  get: (id: string, round?: string | null) => api.get<ApiData<FiledForm>>(`/forms/${encodeURIComponent(id)}${ApiClient.query({ round: round || undefined })}`),
  /** What is wrong on a job's forms, by form id; forms without a problem are left out. */
  problems: (workOrderId: string) => api.get<ApiData<Record<string, string[]>>>(`/forms/problems${ApiClient.query({ workOrderId })}`),
  /** By number, code or id; or the newest one filed of a form. */
  find: (by: { number: string } | { form: string }) => api.get<ApiData<FormLine[]>>(`/forms/find${ApiClient.query(by)}`),
  /** `round`: the one on the screen; refused when the form was sent again since. `state`: RETURNED approves a form after all that is still with the technician. */
  approve: (id: string, round: number, note?: string, state?: "RETURNED") => api.post<ApiData<FormDecision>>(`/forms/${encodeURIComponent(id)}/approve`, { round, expectedState: state, note: note || undefined }),
  /** Back to the technician, who is told why and sends it again. */
  returnForm: (id: string, round: number, reason: string, sections: string[] = []) => api.post<ApiData<FormDecision>>(`/forms/${encodeURIComponent(id)}/return`, { round, reason, sections }),
  list: (params: { customerId?: string; locationId?: string; q?: string; page?: number; pageSize?: number }) =>
    api.get<ApiList<FormLine>>(`/forms${ApiClient.query(params)}`),
};
