"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardToolbarButton } from "@dark-horse-safety/ui";
import { formsApi, type FiledForm } from "@/lib/forms-api";
import { plainForm } from "@/features/forms/form-text";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordPanel } from "@/features/records/record-parts";

const formHref = (id: string) => `/forms/${encodeURIComponent(id)}`;

/** The filed form an inspection or a calibration came from. `id` is null for a record made in the app. */
export function useFiledForm(id: string | null) {
  const { data, error, reload } = useRecordData<FiledForm | null>(id ?? "", async () => (id ? { data: plainForm((await formsApi.get(id)).data) } : { data: null }));
  return { id, form: data, error, reload };
}

export function OpenForm({ id }: { id: string | null }) {
  const router = useRouter();
  if (!id) return null;
  return (
    <DashboardToolbarButton data-print-hide onClick={() => router.push(formHref(id))}>
      Open the full form
    </DashboardToolbarButton>
  );
}

/** The form's place while it loads, or why it could not be shown. */
export function FormWaiting({ filed }: { filed: ReturnType<typeof useFiledForm> }) {
  if (!filed.id || filed.form) return null;
  return (
    <RecordPanel title="The filed form" icon="document">
      <RecordLoad what="the form" error={filed.error} onRetry={filed.reload} />
    </RecordPanel>
  );
}
