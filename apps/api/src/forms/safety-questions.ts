/**
 * The yes/no questions of the client's JSAs, permits and rescue plans and of the ready templates, sorted by hand. Only a No in the first list is a
 * problem, with the plain words to say it in. An entry ending in "…" is the start of a long statement (answered True or
 * False). A new question fails form-checks.spec.ts until a person puts it in one of the three lists.
 * The ready templates (ready-form-templates.ts) put the client's typing mistakes right, so a few are here in both spellings.
 */
export const NO_IS_BAD: Record<string, string> = {
  // Job safety analysis
  'IS TRAINING VALID?': 'Training not valid',
  'ARE ALL EMPLOYEES/CREW MEMBERS TRAINED ON THE TASK TO BE COMPLETED?': 'Not all of the crew are trained on the task',
  'ARE ALL PERSONNEL ON LOCATION AWARE OF THE EVACUATION ROUTES?': 'Not everyone knows the evacuation routes',
  'ARE ALL PERSONNEL WEARING THE PPE REQUIRED FOR THIS TASK?': 'Not everyone wears the required PPE',
  'ARE THE REQUIRED TOOLS AND MATERIALS AVAILABLE?': 'Required tools and materials not available',
  'DOES THE CREW HAVE ALL REQUIRED TRAINING CARDS? (H2S, FIT TEST, CONFINED SPACE ENTRY, ETC)?': 'Crew missing required training cards',
  'HAS EMERGENCY EQUIPMENT SUCH AS FIRE EXTINGUISHERS, EYE WASH STATIONS, SAFETY SHOWERS, AND PHONES BEEN LOCATED?': 'Emergency equipment not located',
  'HAVE ALL TOOLS / EQUIPMENT BEEN INSPECTED BEFORE USED?': 'Not all tools and equipment inspected before use',
  'HAVE YOU WALKED YOUR WORK AREA?': 'Work area not walked',
  'HAVE YOU COMPLETED YOUR EQUIPMENT INSPECTION?': 'Equipment inspection not completed',
  'IS YOUR 4 GAS IN CALIBRATION?': '4 gas monitor not in calibration',
  // Confined space permit
  'IS CONFINED SPACE TRAINING VALID?': 'Confined space training not valid',
  'HAS PRE-JOB MEETING BEEN CONDUCTED?': 'Pre-job meeting not held',
  // Hot work permit
  'DO ALL PERSONNEL HAVE ADQUATE PPE FOR THE TASKS BEING PERFORMED?': 'Not everyone has the right PPE',
  'DO ALL PERSONNEL HAVE ADEQUATE PPE FOR THE TASKS BEING PERFORMED?': 'Not everyone has the right PPE',
  'DO YOU HAVE ACCESS TO SUITABLE FIRE EXTINGUISHING EQUIPMENT WITHIN 2.5FT OF YOUR WORK SITE?': 'No fire extinguishing equipment within 2.5 ft',
  'HAS THE NEAREST RADIO OR TELEPHONE BEEN LOCATED IN CASE OF EMERGENCY?': 'Nearest radio or phone not located',
  'HAVE ALL EQUIPMENT ISOLATIONS REQUIRED BEEN IDENTIFIED AND ISOLATED?': 'Required equipment isolations not done',
  'HAVE YOU COMMUNICATED THE JOB UNDERTAKEN WITH THE PEOPLE AROUND YOUR WORK AREA?': 'People around the work area not told about the job',
  'HAVE YOU INSTALLED ADEQUATE BARRIERS, BARRICADES, SCREENS, ETC TO PROTECT PEOPLE & EQUIPMENT?': 'Barriers and screens not installed',
  'HAVE YOU INSTALLED ADEQUATE SIGNAGE?': 'Signs not installed',
  'HAVE YOU REMOVED OR PROTECTED ALL COMBUSTIBLE MATERIALS WITHIN 30FT OF THE WORK AREA?': 'Combustible materials within 30 ft not removed or protected',
  'HAVE OTHER PERMIT REQUIREMENTS BEEN IDENTIFIED AND COMPLETED (ENERGY CONTROL, CONFINED SPACE, ETC)?': 'Other permit requirements not completed',
  '6 YR & HYDRO IN DATE?': 'Fire extinguisher test out of date',
  // Permit to work
  'HAS PER-JOB MEETING BEEN CONDUCTED?': 'Pre-job meeting not held',
  'HAVE YOU ESTABLISHED A COMMUNICATION METHOD ON LOCATION WHILE WORK IS BEING PERFORMED?': 'No communication method established',
  'I HAVE COMMUNICATED WITH THE CREW AND THEY UNDERSTAND …': 'Procedures not confirmed with the crew',
  'ALL DARK HORSE SAFETY TOOLS & EQUIPMENT HAVE BEEN CLEANED AND PUT AWAY': 'Tools and equipment not cleaned and put away',
  'HAS A TRAINED AND COMPETENT FIRE WATCH BEEN ASSIGNED TO ENSURE THE AREA IS SAFE WHILE WORK IS IN PROGRESS?': 'No trained fire watch assigned',
  'HAVE YOU MADE THE FIRE WATCH AWARE THEY MUST REMAIN IN THE AREA FOR AT LEAST 30 MINUTES AFTER HOT WORK IS COMPLETED?': 'Fire watch not told to stay 30 minutes after hot work',
  'HAVE YOU POSITIONED A FIRE EXTINGUISHER WITHIN 2.5FT OF YOUR WORK AREA?': 'No fire extinguisher within 2.5 ft',
  'DID YOU VERIFY ENERGY ISOLATION?': 'Energy isolation not verified',
  // On-site rescue plan
  'HAS TRAINING ON TASK BEEN VERIFIED?': 'Training on the task not verified',
  'PLEASE CHECK TO VERIFY THE FOLLOWING: …': 'Rescue plan statement not confirmed',
  // Gas sampling and incident reports
  'HAS YOUR EQUIPMENT BEEN INSPECTED & WITHIN CALIBRATION?': 'Detection equipment not inspected or out of calibration',
  'WAS THE SUPERVISOR INFORMED IMMEDIATELY?': 'Supervisor not informed immediately',
};

/** No is as good as Yes: what the job is, or whether something is needed. The hazard lists (foldsNo) count here too. */
export const NO_IS_FINE = [
  'ARE ANY ADDITONAL WORK PERMITS REQUIRED FOR THIS TASK?',
  'ARE ANY ADDITIONAL WORK PERMITS REQUIRED FOR THIS TASK?',
  'ARE YOU WORKING AROUND LIVE SYSTEMS?',
  'DOES THE TASK INVOLVE A CONFINED SPACE?',
  'IS AIR MONITORING REQUIRED?',
  'IS AN SDS REVIEW NECESSARY FOR THIS TASK?',
  'IS THERE A LANGUAGE BARRIER BETWEEN ON-SITE SAFETY & CREW?',
  'ARE THERE ANY OTHER ADDITIONAL HAZARD THAT NEED TO BE ADDRESSED?',
  'ARE THERE ANY OTHER ADDITIONAL HAZARDS THAT NEED TO BE ADDRESSED?',
  'CAN HOT WORK BE MOVED OUTSIDE?',
  'IS A COMPETENT FIRE WATCH REQUIRED FOR 30 MINUTES AFTER HOT WORK HAS BEEN COMPLETED?',
  'IS A COMPETENT FIRE WATCH REQUIRED TO ENSURE THE AREA IS SAFE WHILE WORK IS IN PROGRESS?',
  'IS SIGNAGE REQUIRED?',
  'IS PRE-RIGGING REQUIRED?',
  'IS "PRE-RIGGING" REQUIRED?',
  'ARE WORK PERMITS REQUIRED? IF SO, WHICH ONES?',
  'HEARING PROTECTION REQUIRED',
  'HEARING PROTECTION REQUIRED?',
  'WAS THE EMPLOYEE TAKEN TO THE HOSPITAL?',
  'IS THERE BREATHING AIR EQUIPMENT ON THIS RIG',
];

/** No can also mean "there is none here", so it is shown but not called a problem. */
export const NO_IS_UNCLEAR = [
  'IF THE WORK AREA IS CONGESTED, HAS THE WORK PLAN BEEN COORDINATED WITH OTHER CRAFTS?',
  'HAVE ELECTRICAL HAZARDS BEEN IDENTIFIED?',
  'HAVE YOU PROVIDED PROTECTION FOR CONVEYORS, ELECTRICAL CABLES, LIQUID OR PNUMATIC HOSES, INSTRUMENTS, ETC?',
  'HAVE YOU PROVIDED PROTECTION FOR CONVEYORS, ELECTRICAL CABLES, LIQUID OR PNEUMATIC HOSES, INSTRUMENTS, ETC?',
  'HAVE YOU REMOVED YOUR LOCK?',
  'WERE EMERGENCY SERVICES CONTACTED?',
  'IF YES, WAS AN AMBULANCE DISPATCHED?',
];

const same = (question: string) => question.replace(/\s+/g, ' ').trim().toUpperCase();
const STARTS = Object.keys(NO_IS_BAD).filter((question) => question.endsWith('…'));

/** What a No to this question means, in plain words; null when it is not a problem. */
export function badNo(question: string): string | null {
  const asked = same(question);
  const start = STARTS.find((long) => asked.startsWith(long.slice(0, -1).trim()));
  return NO_IS_BAD[start ?? asked] ?? null;
}
/** Whether a person has sorted this question into one of the lists above. */
export const isSorted = (question: string) => Boolean(badNo(question)) || [...NO_IS_FINE, ...NO_IS_UNCLEAR].includes(same(question));
