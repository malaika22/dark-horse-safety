import { sentenceCase } from "@dark-horse-safety/ui";

type Activity = { type: string; subject?: string | null; outcome?: string | null; sourceChannel?: string | null };

const TYPES: Record<string, string> = { CALL: "Call", VISIT: "Visit", EMAIL: "Email", MEETING: "Meeting", OTHER: "Activity" };
/** The client's own words for a contact that is no call, visit or email. */
const CHANNELS: Record<string, string> = { TEXT: "Text message", LINKEDIN: "LinkedIn message" };
/** On the older call log the subject is the way of contact, which the kind already says. */
const NOT_A_PURPOSE = new Set(["CALL", "EMAIL", "IN PERSON MEET", "IN-PERSON", "LINKEDIN", "OTHER", "TEXT"]);

/** "Text message", "Visit": how the rep was in touch. */
export function activityKind({ type, sourceChannel }: Pick<Activity, "type" | "sourceChannel">) {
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
