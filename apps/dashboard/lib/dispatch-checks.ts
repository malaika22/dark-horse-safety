/** One answer about a job, a person or a truck that is about to be put together (API operations/dispatch/checks). */
export type DispatchCheck = {
  key: string;
  about: "JOB" | "PERSON" | "TRUCK" | "ASSET";
  outcome: "BLOCK" | "WARNING" | "NOT_CHECKED" | "OK";
  /** One plain sentence. */
  text: string;
  /** The record it is about. */
  href: string | null;
  /** A block no reason gets past. */
  final?: true;
};

/** What stops the choice comes first, then what to look at, then what nobody can answer yet, then what is fine. */
export const groupChecks = (checks: DispatchCheck[]) => {
  const of = (outcome: DispatchCheck["outcome"]) => checks.filter((check) => check.outcome === outcome);
  return { blocks: of("BLOCK"), warnings: of("WARNING"), notChecked: of("NOT_CHECKED"), passed: of("OK") };
};

export const isBlocked = (checks: DispatchCheck[]) => checks.some((check) => check.outcome === "BLOCK");

/** Blocked, and a manager may still go ahead with a written reason. */
export const canOverride = (checks: DispatchCheck[]) => isBlocked(checks) && !checks.some((check) => check.final);

export const checksSentence = (checks: DispatchCheck[]) => checks.map((check) => check.text).join(" ");

/** Everything but the job itself, for a list where the job's own checks are shown once. */
export const notAboutJob = (checks: DispatchCheck[]) => checks.filter((check) => check.about !== "JOB");
