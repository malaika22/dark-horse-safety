"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { formsApi, type FormLine } from "@/lib/forms-api";
import { useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { RecordLink, RecordPanel, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { RecordSkeleton } from "@/features/loading/skeletons";

const LOADING = <RecordSkeleton what="the form" facts={5} left={[8, 5]} right={[]} />;

/** The filed forms an old address stands for; one alone opens by itself. */
function useFound(key: string, load: () => Promise<FormLine[]>) {
  const router = useRouter();
  const [found, setFound] = React.useState<{ key: string; forms: FormLine[]; error: string | null } | null>(null);
  React.useEffect(() => {
    let live = true;
    load()
      .then((forms) => {
        if (!live) return;
        if (forms.length === 1) router.replace(`/forms/${forms[0]!.id}`);
        else setFound({ key, forms, error: null });
      })
      .catch((error: unknown) => live && setFound({ key, forms: [], error: error instanceof Error ? error.message : "Could not load this form" }));
    return () => {
      live = false;
    };
    // `key` names everything `load` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return found?.key === key ? found : null;
}

function Choose({ forms }: { forms: FormLine[] }) {
  return (
    <div className="bg-shell p-3 sm:p-5">
      <RecordPanel title="More than one form has this number" icon="document">
        <RecordRows
          items={forms}
          getKey={(form) => form.id}
          render={(form) => (
            <RelatedRow
              title={<RecordLink href={`/forms/${form.id}`}>{form.name}</RecordLink>}
              meta={[form.filedAt ? formatYardDate(form.filedAt) : null, form.filedBy, form.workOrderCode ? `Job ${form.workOrderCode}` : null, form.customerName]}
            />
          )}
        />
      </RecordPanel>
    </div>
  );
}

/**
 * /safety/permits/<number>: the client's JSAs and permits open in the form viewer. Reviews started here and, for
 * extending a permit and its older history, forms filed in the app stay on the review page, given as children.
 */
export function ClientPermitRedirect({ children }: { children: React.ReactNode }) {
  const { id } = useParams<{ id: string }>();
  const number = decodeURIComponent(id);
  const found = useFound(number, async () => (await formsApi.find({ number })).data.filter((form) => form.source === "CLIENT_HISTORY"));
  if (!found) return LOADING;
  return found.forms.length ? <Choose forms={found.forms} /> : children;
}

/** /safety/forms/<form>/preview?submissionId=: that filed form. Without one the page shows the blank form. */
export function FiledFormRedirect({ formId }: { formId: string }) {
  const [submissionId] = useUrlSearch("submissionId");
  const found = useFound(`${formId}|${submissionId}`, async () => (await formsApi.find(submissionId ? { number: submissionId } : { form: formId })).data);
  if (found?.forms.length) return <Choose forms={found.forms} />;
  return (
    <OpsDetailStateGate
      loading={!found}
      skeleton={LOADING}
      error={found ? (found.error ?? "No one has filed this form yet, so there is nothing to show.") : null}
      errorTitle={found && !found.error ? "Nothing filed" : undefined}
      backHref={`/safety/forms/${formId}`}
    >
      {null}
    </OpsDetailStateGate>
  );
}
