import { sentenceCase } from "@dark-horse-safety/ui";
import type { Kind } from "@/features/records/kinds";
import type { CrmSalesWay } from "./crm-api";

type Activity = { type: string; automatic?: boolean; subject?: string | null; outcome?: string | null; sourceChannel?: string | null };

const TYPES: Record<string, string> = { CALL: "Call", VISIT: "Visit", EMAIL: "Email", MEETING: "Meeting", OTHER: "Activity" };
/** The client's own words for a contact that is no call, visit or email. */
const CHANNELS: Record<string, string> = { TEXT: "Text message", LINKEDIN: "LinkedIn message" };
/** The ways of contact as the API counts them, in the words of the figures and columns. */
export const WAY_WORDS: Record<CrmSalesWay, string> = {
  VISIT: "Visits",
  MEETING: "Meetings",
  CALL: "Calls",
  EMAIL: "Emails",
  LINKEDIN: "LinkedIn",
  TEXT: "Texts",
  OTHER: "Other",
};
/** Their icons and colours, of the words above and of `activityKind`. */
export const WAY_KIND: Record<CrmSalesWay, Kind> = { VISIT: "visit", MEETING: "meeting", CALL: "call", EMAIL: "email", LINKEDIN: "linkedin", TEXT: "text", OTHER: "other" };
const WORD_KIND: Record<string, Kind> = { Visit: "visit", Meeting: "meeting", Call: "call", Email: "email", "LinkedIn message": "linkedin", "Text message": "text" };
export const wordKind = (word: string): Kind => WORD_KIND[word] ?? "other";
/** On the older call log the subject is the way of contact, which the kind already says. */
const NOT_A_PURPOSE = new Set(["CALL", "EMAIL", "IN PERSON MEET", "IN-PERSON", "LINKEDIN", "OTHER", "TEXT"]);

/** "Text message", "Visit": how the rep was in touch. */
export function activityKind({ type, sourceChannel, automatic }: Pick<Activity, "type" | "sourceChannel" | "automatic">) {
  if (automatic) return "Note by the app";
  const channel = type === "OTHER" ? CHANNELS[sourceChannel?.toUpperCase() ?? ""] : undefined;
  return channel ?? TYPES[type] ?? sentenceCase(type.replace(/_/g, " "));
}

/** "Intro", "Follow up": what it was for, when that says more than the kind. */
export function activityPurpose(subject?: string | null) {
  const text = subject?.trim();
  return text && !NOT_A_PURPOSE.has(text.toUpperCase()) ? sentenceCase(text) : null;
}

/** The client's logs hold a score where the app has an outcome. Only the newer log says that 5 is the top. */
export function activityResult(outcome: string | null | undefined, of5?: boolean | null): { label: string; value: string } | null {
  const text = outcome?.trim();
  if (!text) return null;
  if (/^\d$/.test(text)) return { label: "Potential", value: of5 ? `${text} of 5` : text };
  return { label: "Outcome", value: sentenceCase(text) };
}
