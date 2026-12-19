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
  versions: Array<{ version: string; date: string; state: string; ack: string; owner: string }>;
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
};

export type OshaCompany = {
  name: string;
  address: string;
  naics: string;
  employees: number;
  hoursYtd: number;
  hoursRolling: number;
  certifyBy: string;
  certifier: string;
  postWindow: string;
};

/** Hours and headcount come from the database at boot (SafetyLiveSync); company details from Settings. */
export function oshaCompanyDefaults(): OshaCompany {
  const next = new Date().getFullYear() + 1;
  return {
    name: '—',
    address: '—',
    naics: '—',
    employees: 0,
    hoursYtd: 0,
    hoursRolling: 0,
    certifyBy: `FEB 1, ${next}`,
    certifier: 'COMPANY EXECUTIVE',
    postWindow: `FEB 1 – APR 30, ${next}`,
  };
}
