"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetLocationRecord } from "@/lib/fleet-api";
import { toastApiError } from "@/lib/toast";
import { useUrlSearch } from "@/lib/use-url-search";
import { useSession } from "@/features/app-shell/session-context";
import { ListSkeleton } from "@/features/loading/skeletons";

export function LocationsPage() {
  const router = useRouter();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [loading, setLoading] = React.useState(true);
  const [rows, setRows] = React.useState<FleetLocationRecord[]>([]);
  const [q, setQ] = useUrlSearch();
  const [menu, setMenu] = React.useState(false);

  React.useEffect(() => {
    void (async () => {
      try {
        const res = await fleetApi.listLocations();
        setRows(res.data.items);
      } catch (err) {
        toastApiError(err);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const visible = rows.filter((row) => {
    const query = q.trim().toLowerCase();
    if (!query) return true;
    return [row.name, row.address, row.city, row.state, row.type.replace("_", " ")].some((value) =>
      String(value ?? "").toLowerCase().includes(query),
    );
  });
  const assets = rows.reduce((sum, row) => sum + (row.assets ?? 0), 0);
  const yards = rows.filter((row) => row.type === "YARD").length;
  const active = rows.filter((row) => row.status === "ACTIVE").length;
  const holding = rows.filter((row) => (row.assets ?? 0) > 0).length;

  if (loading) return <ListSkeleton what="locations" className="space-y-4 bg-shell p-5" heading tiles={4} filters={0} cols={6} />;

  return (
    <div className="space-y-4 bg-shell p-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-sans text-[20px] uppercase text-[#E4E4E7]">Locations</h1>
        {canManage ? (
        <div className="relative">
          <DashboardToolbarButton variant="primary" onClick={() => setMenu((open) => !open)}>
            Add Location
          </DashboardToolbarButton>
          {menu ? (
            <div className="absolute right-0 z-20 mt-2 w-52 rounded-lg border-[0.5px] border-[#27272A] bg-[#161616] p-1">
              {["YARD", "REPAIR_BAY", "STORAGE"].map((type) => (
                <button
                  key={type}
                  type="button"
                  className="block w-full rounded px-3 py-2 text-left font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#18181B]"
                  onClick={() => router.push(`/fleet/trucks/locations/new?type=${type}`)}
                >
                  Add {type.replace("_", " ")}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        ) : null}
      </div>
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell title="Locations" value={String(rows.length)} meta={`${rows.length - yards} BAYS / STORAGE`} />
          <DashboardStatCell title="Active" value={String(active)} meta={`${rows.length - active} INACTIVE`} />
          <DashboardStatCell title="Assets Held" value={String(assets)} meta={`AT ${holding} LOCATION${holding === 1 ? "" : "S"}`} />
          <DashboardStatCell title="Yards" value={String(yards)} meta={`${rows.filter((row) => row.type === "YARD" && row.status === "ACTIVE").length} ACTIVE`} />
        </DashboardStatRow>
      </DashboardStatGrid>
      <DashboardSearchInput placeholder="Search location or address" value={q} onChange={(e) => setQ(e.target.value)} />
      {/* Scrolls sideways on a phone instead of squeezing six columns into 375px. */}
      <div className="overflow-x-auto rounded-lg border-[0.5px] border-[#27272A]">
        <div className="min-w-[720px]">
        <div className="grid grid-cols-[1.2fr_0.8fr_1.2fr_0.6fr_0.8fr_0.7fr] gap-2 border-b-[0.5px] border-[#27272A] px-4 py-2 font-sans text-[12px] uppercase text-[#A1A1AA]">
          <span>Location</span><span>Type</span><span>City / address</span><span>Assets</span><span>Last audited</span><span>Status</span>
        </div>
        {visible.length === 0 ? (
          <p className="px-4 py-6 text-center font-sans text-[13px] uppercase text-[#A1A1AA]">
            {rows.length === 0 ? "No locations yet." : `No locations match “${q.trim()}”.`}
          </p>
        ) : null}
        {visible.map((row) => (
          <div key={row.id} className="grid grid-cols-[1.2fr_0.8fr_1.2fr_0.6fr_0.8fr_0.7fr] items-center gap-2 border-b-[0.5px] border-[#27272A] px-4 py-3 last:border-b-0">
            <button type="button" className="text-left font-sans text-[13px] uppercase text-[#8EB4FF]" onClick={() => router.push(`/fleet/trucks/locations/${row.slug ?? row.id}`)}>
              {row.name}
            </button>
            <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">{row.type.replace("_", " ")}</span>
            <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">{[row.city, row.state].filter(Boolean).join(", ") || row.address || "—"}</span>
            <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">{row.assets ?? 0}</span>
            <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">{row.lastAudit ?? "—"}</span>
            <div className="flex items-center justify-between">
              <DashboardBadge variant={row.status === "ACTIVE" ? "success" : "neutral"}>{row.cardStatus?.replace("_", " ") ?? row.status}</DashboardBadge>
              <DashboardRowActionMenu
                items={[
                  { id: "open", label: "Open Location", onSelect: () => router.push(`/fleet/trucks/locations/${row.slug ?? row.id}`) },
                  ...(canManage
                    ? [
                        { id: "edit", label: "Edit", onSelect: () => router.push(`/fleet/trucks/locations/${row.id}/edit`) },
                        { id: "asset", label: "Add Asset to Location", onSelect: () => router.push(`/fleet/assets/new?home=${encodeURIComponent(row.name)}`) },
                      ]
                    : []),
                ]}
              />
            </div>
          </div>
        ))}
        </div>
      </div>
    </div>
  );
}
