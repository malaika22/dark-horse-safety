import { ApiClient } from "@dark-horse-safety/api-client";
import { api } from "@/lib/api";
import type { ApiList, CrmChoice, CrmRecordEvent } from "@/lib/crm-api";

type ApiData<T> = { data: T };

function q(params?: Record<string, string | number | undefined | null>) {
  return ApiClient.query(
    params as Record<string, string | number | boolean | undefined>,
  );
}

export type SafetyFieldType =
  | "TEXT"
  | "NUMBER"
  | "STATIC_TEXT"
  | "CALCULATOR"
  | "RATING"
  | "DROPDOWN"
  | "SINGLE_CHOICE"
  | "MULTIPLE_CHOICES"
  | "PHOTO"
  | "SIGNATURE"
  | "DRAWING"
  | "STATIC_IMAGE"
  | "DATE"
  | "TIME"
  | "GPS"
  | "CHECKBOX"
  | "LINK"
  | "MIRROR"
  | "BARCODE"
  | string;

export type SafetyFormField = {
  id: string;
  type: SafetyFieldType;
  label: string;
  placeholder?: string;
  required?: boolean;
  options?: string[];
  /** `requiredInLine`: needed on every line that was started. `maxPhotos`: the most pictures one question takes. */
  validation?: { requiredInLine?: boolean; maxPhotos?: number };
  /** Asked only while another question on the form has this answer. */
  visibleWhen?: { field: string; equals: unknown } | null;
};

export type SafetyFormSection = {
  id: string;
  title: string;
  required?: boolean;
  fields: SafetyFormField[];
};

export type SafetyFieldLibraryCategory = {
  category: string;
  items: Array<{ type: string; label: string }>;
};

/** `version` is null on the client's GoCanvas forms (each submission carries its own); they are read-only. */
type SafetyFormHead = {
  id: string;
  code: string;
  title: string;
  version: string | null;
  status: string;
  clientHistory: boolean;
  readOnlyReason: string | null;
  updatedAt: string;
  updatedByName: string | null;
  /** The login that made it: with the admins, who can delete it while it is a draft. */
  createdById: string | null;
  /** A filing waits in the review list until a manager approves it. */
  needsApproval: boolean;
  /** Only admins and supervisors can file it; anybody else only when their job requires it. */
  managersOnly: boolean;
};

export type SafetyFormListItem = SafetyFormHead & {
  submissionCount: number;
  // Not on the client's old forms.
  questionCount?: number;
  /** How many things keep the phone from using it. */
  missing?: number;
  /** Rules ask for it on all jobs, or on some. */
  requiredOn?: "ALL" | "SOME" | null;
};

export type SafetyFormDetail = SafetyFormHead & {
  sections: SafetyFormSection[];
  definition: { sections: SafetyFormSection[] };
  fieldLibrary: SafetyFieldLibraryCategory[];
  createdAt: string;
  submissionCount: number;
  /** What would wait for a form nobody can file any more. Null while the form is not on the phones. */
  neededBy: { rules: string[]; jobs: Array<{ id: string; code: string }> } | null;
  /** Why the phone can't use it as it is; empty when it can. The same list as a refused publish gives in its `details.problems`. */
  phoneCheck: PhoneProblem[];
  /** It is or was on the phones. */
  published: boolean;
  /** What technicians get when it is published, or changed while it is on the phones. */
  nextVersion: string | null;
};

/** What is wrong, in words, and the section and question it is about, by their ids. */
export type PhoneProblem = { message: string; sectionKey?: string; fieldKey?: string };

/** One version of a form that was on the phones. */
export type SafetyFormVersion = {
  version: string;
  title: string;
  /** Null when it was published before this was kept. */
  publishedAt: string | null;
  publishedByName: string | null;
  current: boolean;
  filed: number;
  /** What changed since the version before it; null on the first one. */
  changes: string[] | null;
};

/** A ready form to start from, and the forms that were made from it. */
export type FormTemplate = {
  code: string;
  title: string;
  about: string;
  /** One of the forms the client approved. */
  approved: boolean;
  sections: SafetyFormSection[];
  /** `older`: made from an edition before the one that is offered now. */
  forms: Array<{ id: string; title: string; status: string; older: boolean; differs?: string }>;
};

export type SafetyFormSubmissionRow = {
  id: string;
  code: string;
  submissionNumber: string | null;
  /** GoCanvas form: CONFINED_SPACE_PERMIT, HOT_WORK_PERMIT, ... or JSA / JSA-NEW. */
  type: string | null;
  workOrderId: string | null;
  workOrderCode: string | null;
  customerName: string | null;
  locationLabel: string | null;
  submittedByName: string | null;
  submittedAt: string | null;
  status: string;
  /** The version it was filled in on; null on the client's forms. */
  version: string | null;
};

export type SafetyFormSubmissionQuery = {
  q?: string;
  type?: string;
  version?: string;
  from?: string;
  to?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
};

/** One submission with its own answers, read per record. */
export type SafetyFormPreview = {
  form: { id: string; code: string; title: string; version: string | null };
  submission: {
    id: string;
    code: string;
    submissionNumber: string | null;
    status: string;
    clientStatus: string | null;
    formType: string;
    formVersion: string | null;
    workOrderId: string | null;
    workOrderCode: string | null;
    customerName: string | null;
    locationLabel: string | null;
    submittedByName: string | null;
    submittedAt: string | null;
    lockedAt: string | null;
  };
  answers: {
    fields: Array<{ label: string; value: string }>;
    sections: Array<{ title: string; items: Array<{ title: string; note: string; status: string }> }>;
    tables: Array<{ title: string; columns: string[]; rows: string[][] }>;
    signoffs: Array<{ name: string; role: string; meta: string; status: string }>;
    photos: Array<{ url: string; kind: string; columnName: string }>;
    gps: string | null;
  };
  printTitle: string;
  previewDate: string;
};

/** One of the forms the client used before this app. */
export type ClientForm = {
  id: string;
  /** The client's own name: RIG_INSPECTION___AXIS. */
  name: string;
  category: string;
  /** How many the client filed on it. */
  count: number;
  last: string | null;
  /** Set when the list of filed forms holds `filed` of them, under this kind. */
  kind: string | null;
  filed: number | null;
};

export type FiledListItem = {
  id: string;
  /** The kind of form, "Rig Inspection"; `name` is the form itself. */
  title: string;
  name: string;
  number: string;
  /** YYYY-MM-DD */
  day: string | null;
  workOrder: { id: string | null; code: string } | null;
  customer: string | null;
  /** The location, or the asset it is about. */
  place: string | null;
  person: string | null;
  result: string | null;
  /** From the client's history, not from the phones. */
  client: boolean;
  href: string;
};

export type FiledListQuery = { q?: string; kind?: string; form?: string; result?: string; from?: string; to?: string; dir?: string; page?: number; pageSize?: number };

export type UpdateSafetyFormInput = {
  title?: string;
  sections?: SafetyFormSection[];
  needsApproval?: boolean;
  managersOnly?: boolean;
};

export const safetyApi = {
  listForms(params?: { q?: string; status?: string }) {
    return api.get<
      ApiData<{
        items: SafetyFormListItem[];
        total: number;
        fieldLibrary: SafetyFieldLibraryCategory[];
      }>
    >(`/safety/forms${q(params)}`);
  },

  getForm(id: string) {
    return api.get<ApiData<SafetyFormDetail>>(`/safety/forms/${id}`);
  },

  /** Newest first; `unpublished`: what changed since it came off the phones. */
  formVersions: (id: string) => api.get<ApiData<{ items: SafetyFormVersion[]; unpublished: string[] }>>(`/safety/forms/${id}/versions`),
  formVersion: (id: string, version: string) =>
    api.get<ApiData<{ id: string; version: string; title: string; sections: SafetyFormSection[] }>>(`/safety/forms/${id}/versions/${encodeURIComponent(version)}`),

  /** A draft without questions (admins only). */
  createForm(title: string) {
    return api.post<ApiData<SafetyFormDetail>>("/safety/forms", { title });
  },

  /** The ready forms to start from, and a draft with all questions of one of them (admins only). */
  formTemplates: () => api.get<ApiData<{ items: FormTemplate[] }>>("/safety/forms/templates"),
  createFromTemplate: (code: string) => api.post<ApiData<SafetyFormDetail>>(`/safety/forms/templates/${code}`),

  /** The client's old forms by name, and how many filed forms there are in all. */
  clientForms: () => api.get<ApiData<{ items: ClientForm[]; filed: number }>>("/safety/forms/client"),

  filedForms: (params: FiledListQuery) =>
    api.get<ApiList<FiledListItem> & ApiData<{ choices: Record<"kinds" | "names" | "results", CrmChoice[]> }>>(`/safety/forms/filed${q(params)}`),

  exportFiledForms: (params: FiledListQuery) => api.get<ApiData<{ filename: string; csv: string; count: number }>>(`/safety/forms/filed/export${q(params)}`),

  updateForm(id: string, body: UpdateSafetyFormInput) {
    return api.patch<ApiData<SafetyFormDetail>>(`/safety/forms/${id}`, body);
  },

  /** The phone check of questions that are not saved yet. */
  checkForm: (sections: SafetyFormSection[]) => api.post<ApiData<{ phoneCheck: PhoneProblem[] }>>("/safety/forms/check", { sections }),

  /** For good, and only a draft that nothing points at; refused with the reason otherwise. Its maker or an admin. */
  deleteForm: (id: string) => api.delete<ApiData<{ id: string; deleted: boolean }>>(`/safety/forms/${id}`),

  /** Puts a draft on the technicians' phones, or an archived form back on them (admins only). */
  publishForm(id: string) {
    return api.post<ApiData<SafetyFormDetail>>(`/safety/forms/${id}/publish`);
  },

  /** Takes it off the phones, or puts a draft aside; refused while a rule or an open job needs it (admins only). */
  archiveForm(id: string) {
    return api.post<ApiData<SafetyFormDetail>>(`/safety/forms/${id}/archive`);
  },

  formHistory: (id: string) => api.get<ApiList<CrmRecordEvent>>(`/history/SAFETY_FORM/${id}?pageSize=100`),

  previewForm(id: string, submissionId?: string) {
    return api.get<ApiData<SafetyFormPreview>>(
      `/safety/forms/${id}/preview${q({ submissionId })}`,
    );
  },

  listFormSubmissions(id: string, params: SafetyFormSubmissionQuery) {
    return api.get<
      ApiData<{
        items: SafetyFormSubmissionRow[];
        total: number;
        page: number;
        pageSize: number;
        typeCounts: Array<{ type: string; count: number }>;
      }>
    >(`/safety/forms/${id}/submissions${q(params)}`);
  },
};
