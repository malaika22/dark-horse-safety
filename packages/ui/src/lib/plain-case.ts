/** Short forms the client writes; they stay in capitals. */
const SHORT_FORMS = new Set(
  "ABC AED ANSI AQR ASAP BBS BC BOP BW CBRN CGA CO2 CPR CSA DBA DHS DOT EHS EIN EMS EOD ESD FR GFCI GPS H2S HQ HR HSE IADC ID II JHA JSA LEL LLC LLP LOTO LP LPG LSR MSA NA NM NORM OL OSHA PDF PEC PIC PID PK PM PO PPE PPM PSI PTO PTW PVC QA QHSE RAE SCBA SDS SIMOPS SOP SRB SSE ST TBT TWA TX UL US USA VIN VOC WO XL XT XTII".split(" "),
);
const LITTLE_WORDS = new Set(["A", "AN", "AND", "AT", "BY", "FOR", "IN", "OF", "ON", "OR", "THE", "TO", "WITH"]);
const SHORT_WORDS = new Set("ACE AIR ALL BAY BIG BOB CAR CO DAN DAY DR EL GAS INC JAL JIM JOB JOE JR KIM LAB LEE LOS MAX MR MRS NEW NO OAK OIL OLD ONE PAD PIT RAY RED RIG RIO ROB ROY SAM SAN SKY SR SUN TED TIM TOM TOP TWO WAY".split(" "));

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

/** What the client's forms write in capitals but is read letter by letter: "N/A", "S/N", "07:00 AM", the gas "CO (PPM)", "D" ring, a meter, a class "K" extinguisher. */
const KEPT = /\b[NS]\/[AN]\b|(?<=\d ?)[AP]M\b|\bCO(?= \((?:\d|PPM))|^(?:CO|K)$|"[A-Z]"|\bBW MAX\b/g;
/**
 * After ". ", "? " or a new line, and after "1. "; not after a short form ("ETC. ", "NO. "), nor where a long line only
 * goes on in the next.
 */
const STARTS = /(?:^|(?<![^\n]{60}[^.?!:;\s]\s*)\n|(?<!\b(?:ETC|NO|ST|APPROX|INC|VS|MR|MRS|DR))[.?!]\s)[^A-Z0-9\n]*(?:\d+[.)]\s*)?/g;

/**
 * Longer text in capitals, such as a form's questions and answers: every sentence and every line starts with a capital,
 * and the names given are written as names ("ASK DARK HORSE SAFETY. I AGREE" to "Ask Dark Horse Safety. I agree").
 */
export function plainText(text: string, names: readonly string[] = []): string {
  if (!allCaps(text)) return text;
  const starts = new Set([...text.matchAll(STARTS)].map((match) => match.index + match[0].length));
  const chars = [
    ...text.replace(/[A-Z0-9]+(?:'[A-Z]+)?/g, (word, at: number) => {
      if (word === "I" || word.startsWith("I'")) return `I${word.slice(1).toLowerCase()}`;
      if (/^\d+(?:FT|IN|LBS?|HRS?|MIN|YRS?|TH|ND|RD|ST)$/.test(word)) return word.toLowerCase();
      return isCode(word) ? word : starts.has(at) ? capital(word) : word.toLowerCase();
    }),
  ];
  // Changing case never changes the length, so a part can be written over its own place.
  const write = (at: number, part: string) => chars.splice(at, part.length, ...part);
  for (const match of text.matchAll(KEPT)) write(match.index, match[0]);
  for (const name of names) {
    const written = name.trim();
    const find = written.toUpperCase();
    if (find.length < 3) continue;
    for (let at = text.indexOf(find); at >= 0; at = text.indexOf(find, at + find.length)) {
      if (!/[A-Z0-9]/.test(text.charAt(at - 1)) && !/[A-Z0-9]/.test(text.charAt(at + find.length))) write(at, written);
    }
  }
  return chars.join("");
}
