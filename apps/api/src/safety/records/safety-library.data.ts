export type SafetyPolicy = {
  id: string;
  code: string;
  name: string;
  version: string;
  effectiveDate: string;
  effectiveOn: string;
  category: string;
  acknowledged: number;
  required: number;
  lastRevised: string;
  revisedOn: string;
  status: "ACTIVE" | "REVISION DRAFT" | "ARCHIVED";
  owner: string;
  pendingAck: boolean;
  updatedThisMonth: boolean;
  draft: boolean;
  note: string;
  content: Array<{ heading: string; body: string }>;
  audience: string;
  reack: boolean;
  deadline: string;
  /** Each version: when (with the year) and who published, drafted or archived it (`owner`). */
  versions: Array<{ version: string; date: string; state: string; ack: string; owner: string }>;
  /** Settings changes: what, and who and when. */
  history?: Array<{ text: string; meta: string }>;
};

export type OshaCase = {
  id: string;
  year: number;
  employee: string;
  title: string;
  date: string;
  where: string;
  description: string;
  classification: "DAYS AWAY" | "OTHER RECORDABLE" | "RESTRICTED / TRANSFER" | "DEATH";
  daysAway: number;
  daysRestricted: number;
  injuryType: string;
  privacy: boolean;
  incidentId: string;
  location: string;
  /** Who changed the case and when, newest first (signed-in user, yard time). */
  history?: Array<{ text: string; meta: string }>;
};

/** One 300A year's facts, read per request (oshaFacts): null where Settings or the time entries have nothing. */
export type OshaFacts = {
  name: string | null;
  address: string | null;
  naics: string | null;
  executive: string | null;
  employees: string | null;
  employeesSource: string;
  hours: number;
};
