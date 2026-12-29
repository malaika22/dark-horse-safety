import type { DashboardBadgeVariant } from "@dark-horse-safety/ui";

/** Set by the API for a client job that is stored as COMPLETE but has nothing on file besides its work order. */
export type JobLabel = "NO_PAPERWORK" | "SCHEDULED";

const LABELS: Record<JobLabel, { label: string; variant: DashboardBadgeVariant }> = {
  NO_PAPERWORK: { label: "No paperwork on file", variant: "neutral" },
  SCHEDULED: { label: "Scheduled", variant: "neutral" },
};

/** What to show instead of the job's stored status; null when the stored one stands. Rules keep using the stored status. */
export const jobLabelBadge = (job: { jobLabel?: JobLabel | null }) => (job.jobLabel ? LABELS[job.jobLabel] : null);
