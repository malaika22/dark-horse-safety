"use client";

import * as React from "react";
import { settingsApi } from "@/lib/settings-api";

/** Active people from Settings › Access, for assign / verify pickers. */
export function useStaffNames() {
  const [names, setNames] = React.useState<string[]>([]);
  React.useEffect(() => {
    let cancelled = false;
    settingsApi
      .accessUsers({ status: "ACTIVE", sort: "NAME", pageSize: "100" })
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
