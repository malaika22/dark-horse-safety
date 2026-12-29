/** Short forms the client writes; they stay in capitals. */
const SHORT_FORMS = new Set(
  "ABC AED BBS CBRN CGA CO2 CPR CSA DHS DOT EIN EOD FR GPS H2S HQ HR HSE IADC ID JSA LEL LLC LLP LP MSA NM OSHA PDF PEC PO PPE PSI PTO PTW PVC QA QHSE RAE SCBA SDS SRB SSE ST TBT TX UL US USA VIN WO XL XT".split(" "),
);
const LITTLE_WORDS = new Set(["A", "AN", "AND", "AT", "BY", "FOR", "IN", "OF", "ON", "OR", "THE", "TO", "WITH"]);
const SHORT_WORDS = new Set("ACE AIR ALL BAY BIG BOB CAR CO DAN DAY DR EL GAS INC JIM JOB JOE JR KIM LAB LEE LOS MAX MR MRS NEW NO OAK OIL OLD ONE PAD PIT RAY RED RIG RIO ROB ROY SAM SAN SKY SR SUN TED TIM TOM TOP TWO WAY".split(" "));

const allCaps = (text: string) => /[A-Z]/.test(text) && !/[a-z]/.test(text);
const capital = (word: string) => word.charAt(0) + word.slice(1).toLowerCase();
/** Codes ("DHS-1018", "46001074") and short forms are read letter by letter, so they keep their capitals. */
const isCode = (word: string) => /\d/.test(word) || SHORT_FORMS.has(word);

/** "TRUCK INVENTORY" to "Truck inventory". Text that already has small letters is left as it is. */
export function sentenceCase(text: string): string {
  if (!allCaps(text)) return text;
  let first = true;
  return text.replace(/[A-Z0-9]+(?:'[A-Z]+)?/g, (word) => {
    const start = first;
    first = false;
    return isCode(word) ? word : start ? capital(word) : word.toLowerCase();
  });
}

// O'BRIEN is O'Brien, but STEWART'S is Stewart's.
const nameWord = (word: string) => word.replace(/[A-Z]+/g, (part, at: number) => (at > 0 && part.length < 3 ? part.toLowerCase() : capital(part)));

/** People: "HEWETT, ANN" to "Hewett, Ann". */
export function personCase(text: string): string {
  return allCaps(text) ? text.replace(/[A-Z]+(?:'[A-Z]+)?/g, nameWord) : text;
}

/** Companies and places: "TESTER OIL" to "Tester Oil". Three letters or fewer are mostly initials ("XTO"), so they stay. */
export function nameCase(text: string): string {
  if (!allCaps(text)) return text;
  let first = true;
  return text.replace(/[A-Z0-9]+(?:'[A-Z]+)?/g, (word) => {
    const start = first;
    first = false;
    if (isCode(word)) return word;
    if (LITTLE_WORDS.has(word)) return start ? capital(word) : word.toLowerCase();
    return word.length <= 3 && !SHORT_WORDS.has(word) ? word : nameWord(word);
  });
}
