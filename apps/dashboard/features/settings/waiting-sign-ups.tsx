"use client";

import * as React from "react";
import Link from "next/link";
import { settingsApi } from "@/lib/settings-api";

/** On the Employees list, for admins: people who signed up on the phone and cannot get in until someone approves them. */
export function WaitingSignUps() {
  const [waiting, setWaiting] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    // Extra: without the count the list simply has no line above it.
    settingsApi
      .logins({ state: "WAITING", pageSize: "1" })
      .then(({ data }) => live && setWaiting(data.total))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (!waiting) return null;
  return (
    <p role="status" className="rounded-lg border-[0.5px] border-[#3F3F46] bg-[#18181B] px-4 py-3 font-sans text-[13px] text-[#E4E4E7]">
      {waiting === 1 ? "1 phone app sign-up waits" : `${waiting} phone app sign-ups wait`} for your approval.{" "}
      <Link href="/settings/access-control/users?state=WAITING" className="text-[#7DD3FC] hover:underline">
        Review
      </Link>
    </p>
  );
}
