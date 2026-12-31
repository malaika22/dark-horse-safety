import { formText } from "../forms/form-text";

/** The client's form names come as "RIG_INSPECTION___AXIS__P_A_": what is done, for whom, and which kind of job. */
export const clientFormName = (name: string) =>
  name
    .replace(/_P_A(?=_|$)/, "_P&A")
    .replace(/_{2,}(?=.)/g, " - ")
    .replace(/_/g, " ")
    .trim()
    .split(" - ")
    .map((part) => formText(part))
    .join(" - ")
    .replace("P&a", "P&A");

/** Safety, Form templates, Filed forms: one kind, or one of the client's form names within it. */
export const filedFormsHref = (kind: string, form: string) => `/safety/forms?${new URLSearchParams({ tab: "filed", kind, form })}`;
