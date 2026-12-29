import { ApiError } from "@dark-horse-safety/api-client";
import type { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { crmApi } from "@/lib/crm-api";

/** Releases a held job. When its people can't go on it any more, it says why and asks for a reason to go ahead anyway. */
export async function releaseJob(job: { id: string; status: string }, askPrompt: ReturnType<typeof useCrmDialogs>["askPrompt"]) {
  const body = { expectedStatus: job.status };
  try {
    await crmApi.releaseWorkOrder(job.id, body);
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== "DISPATCH_BLOCKED") throw err;
    const overrideReason = (await askPrompt({ title: "Release it anyway?", label: `${err.message} Reason to go ahead, kept in the job's history`, confirmLabel: "Release anyway" }))?.trim();
    if (!overrideReason) throw err;
    await crmApi.releaseWorkOrder(job.id, { ...body, overrideReason });
  }
}
