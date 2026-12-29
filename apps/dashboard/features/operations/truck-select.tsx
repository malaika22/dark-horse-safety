"use client";

import * as React from "react";
import { DashboardSelectField, personCase } from "@dark-horse-safety/ui";
import { problemWords, shortStockWords, truckStatusBadge } from "@/features/fleet/truck-tabs";
import { fleetApi, type FleetTruckChoice } from "@/lib/fleet-api";
import { NOT_LISTED } from "@/lib/job-trucks";
import { toastApiError } from "@/lib/toast";

/** The trucks a job can be given, read when the form or the dialog opens. Null while they load. */
export function useTruckChoices(open = true) {
  const [trucks, setTrucks] = React.useState<FleetTruckChoice[] | null>(null);
  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void fleetApi
      .truckChoices()
      .then((res) => !cancelled && setTrucks(res.data.items))
      .catch((err) => !cancelled && toastApiError(err));
    return () => {
      cancelled = true;
    };
  }, [open]);
  return trucks;
}

/** What somebody should look at before the truck goes out, in the truck page's words; null when nothing. */
function needsAttention({ status, problems, shortStock }: FleetTruckChoice) {
  const words = [
    ...(status.key === "IN_SHOP" ? [truckStatusBadge(status).label] : []),
    ...problemWords(problems).map(({ title }) => title),
    ...(shortStock ? [shortStockWords(shortStock)] : []),
  ];
  if (words.length) return words.join(", ");
  return status.key === "NEED_REVIEW" ? truckStatusBadge(status).label : null;
}

/** Picks one of the fleet's current trucks. One that needs attention can be picked; what is wrong shows under it. */
export function TruckSelect({
  label = "Truck",
  value,
  onChange,
  trucks,
}: {
  label?: string;
  value: string;
  onChange: (truck: string) => void;
  trucks: FleetTruckChoice[] | null;
}) {
  const chosen = trucks?.find((truck) => truck.name === value);
  const needs = chosen ? needsAttention(chosen) : null;
  const options = (trucks ?? []).map((truck) => ({
    value: truck.name,
    // Most trucks have something to look at, so the list marks only the ones in the shop; the rest shows once picked.
    label: [truck.name, truck.model, truck.driver && personCase(truck.driver), truck.status.key === "IN_SHOP" && "in the shop"].filter(Boolean).join(" · "),
  }));
  // The truck it has now, when it has left the fleet since.
  if (value && !chosen) options.unshift({ value, label: trucks ? `${value} · ${NOT_LISTED.toLowerCase()}` : value });
  return (
    <div className="space-y-1.5">
      <DashboardSelectField
        label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        options={options}
        placeholder="No truck"
        loading={!trucks}
        emptyMessage="No trucks on the fleet list"
      />
      {needs ? <p className="font-sans text-[12px] text-[#FFB900]">Needs attention: {needs}. It can still be picked.</p> : null}
    </div>
  );
}
