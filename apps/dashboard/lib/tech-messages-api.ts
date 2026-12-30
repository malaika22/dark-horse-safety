import { ApiClient } from "@dark-horse-safety/api-client";
import { api } from "@/lib/api";
import type { ApiData } from "@/lib/crm-api";

export type TechMessageKind = "MESSAGE" | "HELP" | "CHECK_IN" | "HOME_ADDRESS" | "LOCATION_ACCESS";

/** Something a technician sent from the phone. */
export type TechMessage = {
  id: string;
  kind: TechMessageKind;
  /** "Call for help: safety issue". */
  kindLabel: string;
  safety: boolean;
  /** NOTED: a check-in, which needs no answer. */
  state: "OPEN" | "DONE" | "APPROVED" | "REJECTED" | "NOTED";
  employee: { id: string; name: string | null };
  subject: string | null;
  text: string | null;
  /** The number of a reported issue ("ISS-000012"), and the photo sent with it. */
  code: string | null;
  photoUrl: string | null;
  /** The new home address of a request; admins only. */
  address: string | null;
  lat: number | null;
  lng: number | null;
  job: { id: string; code: string } | null;
  shift: { id: string; date: string } | null;
  sentAt: string;
  handledAt: string | null;
  handledBy: string | null;
  note: string | null;
  replyCount: number;
};
export type TechMessageDetail = TechMessage & { replies: Array<{ id: string; text: string; by: string; at: string }> };
export type TechMessageList = {
  items: TechMessage[];
  total: number;
  page: number;
  pageSize: number;
  /** How many are open, whatever the filters. */
  open: number;
  people: Array<{ id: string; name: string }>;
};
export type TechMessageFilters = { q?: string; kind?: string; state?: string; employeeId?: string; workOrderId?: string; page?: number; pageSize?: number };

const PATH = "/operations/tech-messages";

export const techMessagesApi = {
  list: (filters: TechMessageFilters) => api.get<ApiData<TechMessageList>>(`${PATH}${ApiClient.query(filters)}`),
  one: (id: string) => api.get<ApiData<TechMessageDetail>>(`${PATH}/${encodeURIComponent(id)}`),
  reply: (id: string, body: { text: string; expectedReplies: number }) => api.post<ApiData<TechMessageDetail>>(`${PATH}/${id}/reply`, body),
  done: (id: string, note?: string) => api.post<ApiData<TechMessageDetail>>(`${PATH}/${id}/done`, { note }),
  approve: (id: string, note?: string) => api.post<ApiData<TechMessageDetail>>(`${PATH}/${id}/approve`, { note }),
  reject: (id: string, reason: string) => api.post<ApiData<TechMessageDetail>>(`${PATH}/${id}/reject`, { reason }),
};

export const techMessageHref = (id: string) => `${PATH}?message=${encodeURIComponent(id)}`;
/** Everything one technician sent. */
export const techMessagesOfHref = (employeeId: string) => `${PATH}?employeeId=${encodeURIComponent(employeeId)}`;
