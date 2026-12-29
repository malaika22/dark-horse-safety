"use client";

import * as React from "react";
import { PageFailed } from "@/features/app-shell/page-failed";

/** A page that breaks inside the app: the menu and header (the layout above it) stay. */
export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  React.useEffect(() => console.error(error), [error]);
  return <PageFailed error={error} retry={retry} />;
}
