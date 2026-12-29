"use client";

import * as React from "react";
import { settingsApi } from "@/lib/settings-api";

/** People who can sign in, for assign / verify pickers. */
export function useStaffNames() {
  const [names, setNames] = React.useState<string[]>([]);
  React.useEffect(() => {
    let cancelled = false;
    settingsApi
      .staffNames()
      .then((res) => {
        if (!cancelled) setNames(res.data.items.map((user) => user.name));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return names;
}
