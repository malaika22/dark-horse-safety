"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardToolbarButton } from "@dark-horse-safety/ui";
import { crmApi, downloadPdf, type CrmQuote } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { BrandLoader } from "@/features/loading/brand-loader";
import { QuotePreviewOverlay, previewOf } from "./quote-flow-modals";

export function QuotePreviewPage({ quoteId }: { quoteId: string }) {
  const router = useRouter();
  const [quote, setQuote] = React.useState<CrmQuote | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await crmApi.getQuote(quoteId);
        if (!cancelled) setQuote(res.data);
      } catch (err) {
        toastApiError(err);
        if (!cancelled) setQuote(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [quoteId]);

  if (loading) {
    return (
      <div className="flex min-h-[320px] items-center justify-center bg-shell p-6">
        <BrandLoader label="Loading preview" />
      </div>
    );
  }
  if (!quote) {
    return (
      <div className="space-y-4 bg-shell p-6">
        <p className="text-sm text-[#A1A1AA]">Quote not found</p>
        <DashboardToolbarButton onClick={() => router.push("/crm/quotes")}>Back to Quotes</DashboardToolbarButton>
      </div>
    );
  }

  return (
    <>
      <div className="bg-shell p-4" data-readable>
        <DashboardToolbarButton onClick={() => router.push(`/crm/quotes/${quote.id}`)}>
          Back to Quote
        </DashboardToolbarButton>
      </div>
      <QuotePreviewOverlay
        open
        onClose={() => {
          window.history.back();
        }}
        {...previewOf(quote)}
        onPrint={() => window.print()}
        onDownload={async () => {
          try {
            const res = await crmApi.exportQuotes({
              ids: quote.id,
              format: "pdf",
            });
            if (res.data.pdf) {
              downloadPdf(res.data.pdf, res.data.filename);
              toastSuccess("PDF downloaded");
            }
          } catch (err) {
            toastApiError(err);
          }
        }}
      />
    </>
  );
}
