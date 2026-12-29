import { ApiClient } from "@dark-horse-safety/api-client";
import { api } from "@/lib/api";
import type { ApiData, ApiList } from "@/lib/crm-api";

export type QuestionKind = "text" | "choice" | "yesno" | "number" | "date" | "time" | "gps" | "photo" | "signature";
/** No url: the form names a picture the client's files don't hold. */
export type FormPhoto = { url: string | null };
export type FormAnswer = { text: string | null; photos: FormPhoto[] };
export type FormItem = FormAnswer & { question: string; kind: QuestionKind; signer?: string | null };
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

export const formsApi = {
  get: (id: string) => api.get<ApiData<FiledForm>>(`/forms/${encodeURIComponent(id)}`),
  /** By number, code or id; or the newest one filed of a form. */
  find: (by: { number: string } | { form: string }) => api.get<ApiData<FormLine[]>>(`/forms/find${ApiClient.query(by)}`),
  list: (params: { customerId?: string; q?: string; page?: number; pageSize?: number }) =>
    api.get<ApiList<FormLine>>(`/forms${ApiClient.query(params)}`),
};
