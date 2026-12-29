"use client";

import { useRouter } from "next/navigation";
import { DashboardToolbarButton } from "@dark-horse-safety/ui";
import { RecordEmpty } from "@/features/records/record-parts";

/** Shown in place of a page that could not be drawn. */
export function PageFailed({ error, retry }: { error: Error; retry: () => void }) {
  const router = useRouter();
  // The app was updated while this tab was open: its old files are gone, and only a full reload gets the new ones.
  const outdated = /chunk/i.test(`${error.name} ${error.message}`);
  return (
    <div data-readable className="flex min-h-[60vh] flex-col items-center justify-center bg-shell p-3 sm:p-5">
      <RecordEmpty
        bare
        kind="failed"
        title="This page can't be shown right now"
        why="Something went wrong on our side. Nothing you saved is lost. The app may be updating, so try again in a few minutes."
      />
      <div className="-mt-4 flex flex-wrap justify-center gap-2">
        <DashboardToolbarButton variant="primary" onClick={() => (outdated ? window.location.reload() : retry())}>
          Try again
        </DashboardToolbarButton>
        <DashboardToolbarButton onClick={() => (window.history.length > 1 ? router.back() : router.replace("/dashboard"))}>Back</DashboardToolbarButton>
      </div>
    </div>
  );
}
