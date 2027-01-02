"use client";

import * as React from "react";
import { DashboardToolbarButton, cn, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { fleetApi, type FleetTruckChoice } from "@/lib/fleet-api";

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Opens another truck from its page: type part of a number, model or driver, and pick it. */
export function TruckSwitcher({ current, onPick }: { current: string; onPick: (id: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const [trucks, setTrucks] = React.useState<FleetTruckChoice[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [typed, setTyped] = React.useState("");
  const [review, setReview] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const root = React.useRef<HTMLDivElement>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  const listId = React.useId();

  const load = () => {
    setFailed(false);
    fleetApi
      .truckChoices()
      .then((res) => setTrucks(res.data.items))
      .catch(() => setFailed(true));
  };
  const close = (focus = false) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };

  React.useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (trucks ?? []).filter((truck) => {
    const text = [truck.name, truck.model, truck.driver].join(" ").toLowerCase();
    return words.every((word) => text.includes(word)) && (!review || truck.status.key !== "READY");
  });
  const at = Math.min(active, shown.length - 1);

  function pick(truck: FleetTruckChoice | undefined) {
    if (!truck) return;
    close(true);
    if (truck.name !== current) onPick(slug(truck.name));
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      event.stopPropagation();
      close(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = Math.max(0, Math.min(shown.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)));
      setActive(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(shown[at]);
    }
  }

  return (
    <div ref={root} className="relative" data-print-hide>
      <DashboardToolbarButton
        ref={button}
        showChevron
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setTyped("");
          setActive(0);
          setOpen((v) => !v);
          if (!open) load();
        }}
      >
        Switch truck
      </DashboardToolbarButton>
      {open ? (
        <div role="dialog" aria-label="Switch truck" className="absolute right-0 top-full z-50 mt-1 w-[300px] max-w-[calc(100vw-40px)] rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-2 font-sans shadow-xl">
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={shown.length ? `${listId}-${at}` : undefined}
            aria-label="Search trucks"
            placeholder="Search trucks"
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            className="h-9 w-full rounded-[8px] border-[0.5px] border-[#27272A] bg-[#09090B] px-3 text-[14px] text-[#E4E4E7] placeholder:text-[#A1A1AA]"
          />
          <label className="flex cursor-pointer items-center gap-2 px-2 py-2 text-[13px] text-[#A1A1AA]">
            <input type="checkbox" checked={review} onChange={(event) => { setReview(event.target.checked); setActive(0); }} />
            Only trucks that are not ready
          </label>
          {failed ? (
            <p className="px-2 py-2 text-[13px] text-[#A1A1AA]">
              Could not load the trucks.{" "}
              <button type="button" onClick={load} className="underline underline-offset-2">
                Try again
              </button>
            </p>
          ) : !trucks ? (
            <p role="status" className="px-2 py-2 text-[13px] text-[#A1A1AA]">Loading trucks…</p>
          ) : (
            <>
              <ul id={listId} role="listbox" aria-label="Trucks" className="max-h-[300px] overflow-y-auto">
                {shown.map((truck, index) => (
                  <li
                    key={truck.name}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={truck.name === current}
                    onPointerMove={() => setActive(index)}
                    onClick={() => pick(truck)}
                    className={cn("flex cursor-pointer items-start justify-between gap-3 rounded-md px-2 py-2", index === at && "bg-[#27272A]")}
                  >
                    <span className="min-w-0">
                      <span className="block text-[13px] text-[#E4E4E7]">{truck.name}</span>
                      <span className="block truncate text-[12px] text-[#A1A1AA]">{[truck.driver && personCase(truck.driver), truck.model && nameCase(truck.model)].filter(Boolean).join(" · ") || "Nobody assigned"}</span>
                    </span>
                    <span className="shrink-0 text-[12px] text-[#A1A1AA]">{truck.name === current ? "This truck" : sentenceCase(truck.status.label)}</span>
                  </li>
                ))}
              </ul>
              <p role="status" className="px-2 pb-1 pt-2 text-[12px] text-[#A1A1AA]">
                {shown.length ? `${shown.length} of ${trucks.length} trucks` : "No truck matches"}
              </p>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
