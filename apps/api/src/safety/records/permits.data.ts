export type PermitCheck = { title: string; note: string; status: string };
export type PermitSection = { title: string; items: PermitCheck[] };

export type PermitRecord = {
  id: string;
  type: 'JSA' | 'PTW';
  wo: string;
  customer: string;
  location: string;
  job: string;
  submittedBy: string;
  submittedMeta: string;
  reviewer: string;
  reviewerMeta: string;
  date: string;
  dateOn: string;
  hazards: number;
  version: string;
  status: string;
  hardGate: boolean;
  expiring: boolean;
  expiry: string;
  active: boolean;
  technician: string;
  truck: string;
  submittedWhen: string;
  overridden: boolean;
  nonCompliant: boolean;
  overrideReason: string;
  fields: Array<{ label: string; value: string }>;
  sections: PermitSection[];
  signoffs: Array<{ name: string; role: string; meta: string; status: string }>;
  history: Array<{ title: string; meta: string; badge: string }>;
  priorOverrides: Array<{ title: string; meta: string }>;
  photos: Array<{ url: string; kind: string; columnName: string; name?: string }>;
  source?: string;
};

function permit(row: Partial<PermitRecord> & Pick<PermitRecord, 'id' | 'type' | 'wo' | 'customer' | 'submittedBy' | 'status'>): PermitRecord {
  const technician = row.technician ?? row.submittedBy;
  return {
    location: 'WOLFCAMP 12-4H',
    job: row.type === 'PTW' ? 'HOT WORK' : 'MAINTENANCE',
    submittedMeta: 'TODAY',
    reviewer: 'UNASSIGNED',
    reviewerMeta: 'IN QUEUE',
    date: 'JUN 13',
    dateOn: '2026-06-13',
    hazards: 3,
    version: '',
    hardGate: false,
    expiring: false,
    expiry: '',
    active: false,
    truck: 'TRUCK 11',
    submittedWhen: 'JUN 13, 2026 · 06:52',
    overridden: false,
    nonCompliant: false,
    overrideReason: '',
    fields: [
      { label: row.type === 'PTW' ? 'PERMIT TYPE AND WORK' : 'JOB DESCRIPTION', value: row.job ?? 'FIELD WORK' },
      { label: 'LOCATION / WELL', value: row.location ?? 'WOLFCAMP 12-4H' },
    ],
    sections: [
      {
        title: row.type === 'PTW' ? 'PERMIT CONDITIONS' : 'LIFE SAVING RULES',
        items: [{ title: 'WORK AUTHORIZATION', note: 'REVIEWED WITH THE CREW', status: 'COMPLETE' }],
      },
    ],
    signoffs: [{ name: technician, role: 'TECHNICIAN', meta: 'ON FILE', status: 'SIGNED' }],
    history: [{ title: `SUBMITTED · ${row.version || 'V1'}`, meta: `${technician} · ${row.submittedWhen ?? 'JUN 13'}`, badge: '' }],
    priorOverrides: [],
    photos: [],
    source: 'review',
    ...row,
    technician,
  };
}

export function permitSeed(): PermitRecord[] {
  return [
    permit({
      id: 'JSA-6611', type: 'JSA', wo: '46006011', customer: 'PERMIAN BASIN', location: 'WOLFCAMP 12-4H',
      job: 'MAINTENANCE · TANK WASHOUT', submittedBy: 'T. WHITLOCK', submittedMeta: 'TODAY 06:52',
      reviewer: 'UNASSIGNED', reviewerMeta: 'IN QUEUE', date: 'JUN 13', dateOn: '2026-06-13', hazards: 4,
      version: '', status: 'IN QUEUE', hardGate: true, active: true, technician: 'T. WHITLOCK', truck: 'TRUCK 11',
      submittedWhen: 'JUN 13, 2026 · 06:52 (7H 21M AGO)',
      fields: [
        { label: 'JOB DESCRIPTION', value: 'MAINTENANCE · TANK WASHOUT' },
        { label: 'JOB START / END', value: '07:00 AM – 05:00 PM' },
        { label: 'LOCATION / WELL', value: 'WOLFCAMP 12-4H · PERMIAN BASIN' },
        { label: 'COMPANY HSE REP', value: 'J. WHITFIELD · PERMIAN BASIN' },
        { label: 'EMERGENCY ACTION PLAN', value: 'EMS 432-354-2512 · MIDLAND MEMORIAL HOSPITAL' },
      ],
      sections: [
        { title: 'LIFE SAVING RULES', items: [
          { title: 'ENERGY ISOLATION', note: '', status: 'COMPLETE' },
          { title: 'LINE OF FIRE', note: '', status: 'COMPLETE' },
          { title: 'SAFE MECHANICAL LIFTING', note: '', status: 'COMPLETE' },
          { title: 'CONFINED SPACE ENTRY', note: 'TANK ENTRY NOT PLANNED', status: 'NOT APPLICABLE' },
          { title: 'HOT WORK', note: '', status: 'NOT APPLICABLE' },
          { title: 'WORK AUTHORIZATION', note: '', status: 'COMPLETE' },
        ] },
        { title: 'HAZARDS IDENTIFIED · 4', items: [
          { title: 'PRESSURISED WASHOUT LINE', note: 'CONTROL: BLEED DOWN AND VERIFY ZERO PRESSURE BEFORE BREAKING THE CONNECTION', status: 'CONTROLLED' },
          { title: 'VAPOUR IN THE TANK', note: 'CONTROL: GAS TEST BEFORE AND DURING, ATTENDANT AT THE HATCH', status: 'CONTROLLED' },
          { title: 'SLIPS ON A WET DECK', note: 'CONTROL: ANTI-SLIP MATS, THREE POINTS OF CONTACT', status: 'CONTROLLED' },
          { title: 'PRESSURE RELEASE ON THE FLOWBACK LINE', note: 'NO CONTROL LISTED', status: 'MISSING CONTROL' },
        ] },
      ],
      signoffs: [
        { name: 'T. WHITLOCK', role: 'TECHNICIAN', meta: '06:48 · 31.9973° N, 102.0779° W', status: 'SIGNED' },
        { name: 'C. HOLLIS', role: 'CREW', meta: '06:50 · 31.9973° N, 102.0779° W', status: 'SIGNED' },
        { name: 'S. NGUYEN', role: 'SUPERVISOR', meta: 'NOT SIGNED YET', status: 'PENDING' },
      ],
      history: [
        { title: 'SUBMITTED · V1', meta: 'T. WHITLOCK · JUN 13, 06:52', badge: '' },
        { title: 'HARD-GATE SET · CLOCK-IN BLOCKED', meta: 'SYSTEM · JUN 13, 06:52', badge: 'HARD-GATE' },
        { title: 'IN QUEUE · UNASSIGNED', meta: 'WAITING 7H 21M', badge: '' },
      ],
      priorOverrides: [
        { title: 'A. COOK UNBLOCKED BY R. CROWFORD', meta: 'JUN 9, 06:58 AM · REASON: CUSTOMER EMERGENCY CALL-OUT, JSA COMPLETED ON SITE AT 07:20' },
      ],
    }),
    permit({
      id: 'JSA-6612', type: 'JSA', wo: '46006012', customer: 'LONESTAR', location: 'BONE SPRING 8-2H',
      job: 'ROD PUMP SERVICE', submittedBy: 'K. OSEI', submittedMeta: 'TODAY 06:58', reviewer: 'UNASSIGNED',
      reviewerMeta: 'IN QUEUE', hazards: 3, version: 'V1', status: 'HARD-GATE', hardGate: true, active: true,
      technician: 'K. OSEI', truck: 'TRUCK 07', submittedWhen: 'JUN 13, 2026 · 06:58',
    }),
    permit({
      id: 'JSA-6613', type: 'JSA', wo: '46006013', customer: 'CACTUS', location: 'WOLFCAMP 4-1H',
      job: 'PRESSURE TEST', submittedBy: 'A. COOK', submittedMeta: 'TODAY 07:04', reviewer: 'D. REED',
      reviewerMeta: 'RESUBMITTED', hazards: 5, version: 'V2', status: 'HARD-GATE', hardGate: true, active: true,
      technician: 'A. COOK', truck: 'TRUCK 03', submittedWhen: 'JUN 13, 2026 · 07:04',
    }),
    permit({
      id: 'PTW-6614', type: 'PTW', wo: '46006014', customer: 'RIO GRANDE', location: 'AVALON 1-2H',
      job: 'HOT WORK · FLANGE CUT', submittedBy: 'P. GRANT', submittedMeta: 'TODAY 07:10', reviewer: 'S. NGUYEN',
      reviewerMeta: 'IN QUEUE', hazards: 6, version: 'V1', status: 'HARD-GATE', hardGate: true, active: true,
      technician: 'P. GRANT', truck: 'TRUCK 09', submittedWhen: 'JUN 13, 2026 · 07:10',
    }),
    permit({
      id: 'PTW-6602', type: 'PTW', wo: '46005951', customer: 'LONESTAR', location: 'BONE SPRING 3-6H',
      job: 'CONFINED SPACE · TANK ENTRY', submittedBy: 'D. REED', submittedMeta: '2 DAYS', reviewer: 'S. NGUYEN',
      reviewerMeta: 'IN QUEUE', date: 'JUN 11', dateOn: '2026-06-11', hazards: 5, version: 'V2', status: 'PENDING',
      active: true, technician: 'D. REED', truck: 'TRUCK 02', submittedWhen: 'JUN 11, 2026 · 09:10',
    }),
    permit({
      id: 'JSA-6605', type: 'JSA', wo: '46005955', customer: 'DELAWARE', location: 'WOLFCAMP 9-3H',
      job: 'RIG-DOWN', submittedBy: 'J. MARTINEZ', submittedMeta: '1 DAY', reviewer: 'D. REED',
      reviewerMeta: 'IN QUEUE', date: 'JUN 12', dateOn: '2026-06-12', hazards: 5, version: 'V1', status: 'PENDING',
      active: true, technician: 'J. MARTINEZ', truck: 'TRUCK 04', submittedWhen: 'JUN 12, 2026 · 14:20',
    }),
    permit({
      id: 'PTW-6604', type: 'PTW', wo: '46005953', customer: 'RIO GRANDE', location: 'AVALON 3-3H',
      job: 'HOT WORK · CUT AND WELD FLOWLINE BRACKET', submittedBy: 'S. NGUYEN', submittedMeta: 'TODAY 05:30',
      reviewer: 'D. REED', reviewerMeta: 'AT 05:48', hazards: 3, version: 'V2', status: 'EXTEND', expiring: true,
      expiry: 'EXPIRES IN 1H 42M', active: true, technician: 'S. NGUYEN', truck: 'TRUCK 06',
      submittedWhen: 'JUN 13, 2026 · 05:30',
      fields: [
        { label: 'PERMIT TYPE AND WORK', value: 'HOT WORK · CUT AND WELD FLOWLINE BRACKET' },
        { label: 'VALID', value: '05:48 AM – 3:55 PM · 10 HOURS' },
        { label: 'FIRE WATCH', value: 'S. NGUYEN · 60 MINUTES AFTER WORK STOPS' },
        { label: 'GAS TEST', value: 'LEL 0% AT 05:40 · RE-TEST EVERY 2 HOURS' },
      ],
      sections: [
        { title: 'PERMIT CONDITIONS', items: [
          { title: 'GAS TEST BEFORE AND DURING WORK', note: '', status: 'COMPLETE' },
          { title: 'FIRE EXTINGUISHER AT THE WORK SITE', note: '', status: 'COMPLETE' },
          { title: 'SPARKS CONTAINED WITH WELDING BLANKETS', note: '', status: 'COMPLETE' },
          { title: 'FLAMMABLES REMOVED WITHIN 35 FT', note: '', status: 'COMPLETE' },
        ] },
        { title: 'HAZARDS IDENTIFIED · 3', items: [
          { title: 'IGNITION OF RESIDUAL VAPOUR', note: 'CONTROL: GAS TEST, PURGE LINE, RE-TEST EVERY 2 HOURS', status: 'CONTROLLED' },
          { title: 'BURNS AND UV EXPOSURE', note: 'CONTROL: WELDING PPE, SCREENS AROUND THE WORK AREA', status: 'CONTROLLED' },
          { title: 'FIRE AFTER WORK STOPS', note: 'CONTROL: 60-MINUTE FIRE WATCH', status: 'CONTROLLED' },
        ] },
      ],
      signoffs: [
        { name: 'S. NGUYEN', role: 'TECHNICIAN', meta: '05:30 · 31.9418° N, 102.1872° W', status: 'SIGNED' },
        { name: 'D. REED', role: 'APPROVER', meta: '05:48 · REMOTE APPROVAL', status: 'SIGNED' },
      ],
      history: [
        { title: 'EXPIRY WARNING SENT · TECHNICIAN + SUPERVISOR', meta: 'SYSTEM · JUN 13, 1:55 PM · WITHIN 2 HOURS', badge: 'NOTIFIED' },
        { title: 'APPROVED · V2', meta: 'D. REED · JUN 13, 05:48', badge: 'APPROVED' },
        { title: 'SUBMITTED · V2', meta: 'S. NGUYEN · JUN 13, 05:30', badge: '' },
      ],
    }),
    permit({
      id: 'PTW-6608', type: 'PTW', wo: '46005957', customer: 'VAQUERO', location: 'PHANTOM 2-5H',
      job: 'HOT WORK · PIPE SUPPORT', submittedBy: 'L. ORTEGA', submittedMeta: 'TODAY 05:55',
      reviewer: 'S. NGUYEN', reviewerMeta: 'AT 06:10', hazards: 5, version: 'V2', status: 'APPROVED',
      expiring: true, expiry: 'EXPIRES IN 9H 10M', active: true, technician: 'L. ORTEGA', truck: 'TRUCK 12',
      submittedWhen: 'JUN 13, 2026 · 05:55',
    }),
    permit({
      id: 'JSA-6590', type: 'JSA', wo: '46005940', customer: 'PERMIAN BASIN', submittedBy: 'C. HOLLIS',
      reviewer: 'D. REED', reviewerMeta: 'JUN 10', date: 'JUN 10', dateOn: '2026-06-10', status: 'APPROVED', version: 'V1',
    }),
    permit({
      id: 'PTW-6588', type: 'PTW', wo: '46005938', customer: 'LONESTAR', submittedBy: 'R. GRANT',
      reviewer: 'S. NGUYEN', reviewerMeta: 'JUN 9', date: 'JUN 9', dateOn: '2026-06-09', status: 'APPROVED', version: 'V1',
    }),
    permit({
      id: 'JSA-6581', type: 'JSA', wo: '46005931', customer: 'CACTUS', submittedBy: 'A. COOK',
      reviewer: 'D. REED', reviewerMeta: 'JUN 8', date: 'JUN 8', dateOn: '2026-06-08', status: 'APPROVED', version: 'V2',
    }),
    permit({
      id: 'JSA-6598', type: 'JSA', wo: '46005948', customer: 'DELAWARE', submittedBy: 'T. WHITLOCK',
      reviewer: 'D. REED', reviewerMeta: 'JUN 12', date: 'JUN 12', dateOn: '2026-06-12', status: 'REJECTED', version: 'V1',
      hardGate: true, history: [{ title: 'REJECTED', meta: 'HAZARD CONTROL MISSING ON THE FLOWBACK LINE', badge: 'REJECTED' }],
    }),
    permit({
      id: 'PTW-6594', type: 'PTW', wo: '46005944', customer: 'RIO GRANDE', submittedBy: 'P. GRANT',
      reviewer: 'S. NGUYEN', reviewerMeta: 'JUN 11', date: 'JUN 11', dateOn: '2026-06-11', status: 'REJECTED', version: 'V2',
      hardGate: true, history: [{ title: 'REJECTED', meta: 'GAS TEST NOT RECORDED BEFORE HOT WORK', badge: 'REJECTED' }],
    }),
  ];
}
