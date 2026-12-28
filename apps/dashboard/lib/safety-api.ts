import { ApiClient } from "@dark-horse-safety/api-client";
import { api } from "@/lib/api";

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
};

export type SafetyFormListItem = SafetyFormHead & {
  submissionCount: number;
};

export type SafetyFormDetail = SafetyFormHead & {
  sections: SafetyFormSection[];
  definition: { sections: SafetyFormSection[] };
  fieldLibrary: SafetyFieldLibraryCategory[];
  createdAt: string;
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
};

export type SafetyFormSubmissionQuery = {
  q?: string;
  type?: string;
  from?: string;
  to?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
};

/** One submission with its own answers, read per record. Phones show their last 4 unless an admin reveals them. */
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
  masked: boolean;
  canReveal: boolean;
  printTitle: string;
  previewDate: string;
};

export type UpdateSafetyFormInput = {
  title?: string;
  version?: string;
  status?: "DRAFT" | "ACTIVE" | "ARCHIVED";
  sections?: SafetyFormSection[];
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

  updateForm(id: string, body: UpdateSafetyFormInput) {
    return api.patch<ApiData<SafetyFormDetail>>(`/safety/forms/${id}`, body);
  },

  previewForm(id: string, submissionId?: string, reveal = false) {
    return api.get<ApiData<SafetyFormPreview>>(
      `/safety/forms/${id}/preview${q({ submissionId, reveal: reveal ? 1 : undefined })}`,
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
