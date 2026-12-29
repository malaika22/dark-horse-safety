import type { DashboardBadgeVariant } from "@dark-horse-safety/ui";

/** Set by the API for a client job that is stored as COMPLETE but has nothing on file besides its work order. */
export type JobLabel = "NO_PAPERWORK" | "SCHEDULED";

type Badge = { label: string; variant: DashboardBadgeVariant };

const LABELS: Record<JobLabel, Badge> = {
  NO_PAPERWORK: { label: "No paperwork on file", variant: "neutral" },
  SCHEDULED: { label: "Scheduled", variant: "neutral" },
};

/** What to show instead of the job's stored status; null when the stored one stands. Rules keep using the stored status. */
export const jobLabelBadge = (job: { jobLabel?: JobLabel | null }) => (job.jobLabel ? LABELS[job.jobLabel] : null);

/** The steps of a job in words. Scheduled and Waiting for review are worked out by the API (shownStatus), never stored. */
const STEPS: Record<string, Badge> = {
  DRAFT: { label: "Draft", variant: "neutral" },
  PENDING: { label: "Draft", variant: "neutral" },
  OPEN: { label: "Open", variant: "warning" },
  SCHEDULED: { label: "Scheduled", variant: "info" },
  IN_PROGRESS: { label: "In progress", variant: "offline" },
  WAITING_REVIEW: { label: "Waiting for review", variant: "review" },
  ON_HOLD: { label: "On hold", variant: "warning" },
  COMPLETE: { label: "Complete", variant: "success" },
  ARCHIVED: { label: "Cancelled", variant: "neutral" },
};

/** The one status of a job, as a word and a colour: its client label, else the step it is at. */
export function jobStatusBadge(job: { jobLabel?: JobLabel | null; shownStatus?: string | null; status?: string | null }): Badge {
  const step = job.shownStatus ?? job.status ?? "";
  const words = step.replace(/_/g, " ").toLowerCase();
  return jobLabelBadge(job) ?? STEPS[step] ?? { label: words.charAt(0).toUpperCase() + words.slice(1), variant: "warning" };
}
