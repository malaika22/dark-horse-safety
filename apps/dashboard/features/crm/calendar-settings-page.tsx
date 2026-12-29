"use client";

import * as React from "react";
import Link from "next/link";
import { DashboardSelect, DashboardPanel } from "@dark-horse-safety/ui";
import { crmApi } from "@/lib/crm-api";
import { settingsApi } from "@/lib/settings-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { AdminOnlyNote, useIsAdmin } from "@/features/settings/settings-frame";

/**
 * CRM → Connected Calendar (Figma "Connected Calendar Settings").
 * Live calendar sync runs in Phase 2: there is no OAuth link or sync job, so both
 * calendars always show "Not connected" and nothing reads the sync options yet.
 * Persisted through GET/PUT /settings/calendar (saving is for admins only).
 */

type State = {
  twoWay: boolean;
  showSales: boolean;
  includeFollowUps: boolean;
  reminder: string;
};

const DEFAULT: State = {
  twoWay: true,
  showSales: true,
  includeFollowUps: true,
  reminder: "15 min before",
};

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <DashboardPanel className="p-5">
      <h2 className="mb-5 font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">{title}</h2>
      {children}
    </DashboardPanel>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">
        {label}
        {hint ? <span className="block text-[11px] normal-case text-[#52525C]">{hint}</span> : null}
      </span>
      <span className="font-sans text-[12px] uppercase leading-4 text-[#E4E4E7]">{children}</span>
    </div>
  );
}

function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`rounded-[4px] px-1.5 py-0.5 font-sans text-[11px] uppercase leading-4 ${
        on ? "bg-[#032E15] text-[#05DF72]" : "bg-[#27272A] text-[#71717B]"
      }`}
    >
      {on ? "On" : "Off"}
    </button>
  );
}

export function CalendarSettingsPage() {
  const isAdmin = useIsAdmin();
  const [s, setS] = React.useState<State>(DEFAULT);
  const [loaded, setLoaded] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [repCount, setRepCount] = React.useState<number | null>(null);

  // Reps the calendar covers: supervisor logins plus reps known only by name (as the rep filters list them).
  // The ADMIN login is a system account, not a sales rep, so it is not counted.
  React.useEffect(() => {
    let cancelled = false;
    Promise.all([crmApi.lookupReps(), crmApi.lookupRepNames()])
      .then(([users, names]) => {
        if (!cancelled) setRepCount(users.data.filter((u) => u.role !== "ADMIN").length + names.data.length);
      })
      .catch(() => {
        if (!cancelled) setRepCount(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    settingsApi
      .calendarSettings()
      .then((res) => {
        if (cancelled) return;
        const d = res.data;
        setS({
          twoWay: d.twoWaySync,
          showSales: d.showSalesActivities,
          includeFollowUps: d.includeFollowUps,
          reminder: d.defaultReminder,
        });
        setLoaded(true);
      })
      // Leave the controls locked on a failed load so Save cannot overwrite the row with page defaults.
      .catch((e) => toastApiError(e));
    return () => {
      cancelled = true;
    };
  }, []);

  const set = <K extends keyof State>(k: K, v: State[K]) => setS((p) => ({ ...p, [k]: v }));

  async function save() {
    setSaving(true);
    try {
      await settingsApi.saveCalendarSettings({
        // No OAuth link exists yet, so nothing is connected (also clears an old schema-default "true").
        outlookConnected: false,
        googleConnected: false,
        twoWaySync: s.twoWay,
        showSalesActivities: s.showSales,
        includeFollowUps: s.includeFollowUps,
        defaultReminder: s.reminder,
      });
      toastSuccess("Calendar settings saved");
    } catch (e) {
      toastApiError(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <AdminOnlyNote />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Calendar connections">
          <div className="space-y-3">
            {/* There is no OAuth link or sync job yet (Phase 2), so neither calendar can be connected. */}
            {["Microsoft Outlook", "Google Calendar"].map((name) => (
              <div key={name}>
                <p className="font-sans text-[12px] uppercase leading-4 text-[#E4E4E7]">{name}</p>
                <p className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">Not connected · connecting comes in Phase 2</p>
              </div>
            ))}
          </div>
        </Card>

        <Card title="Scope">
          <Row label="Synced types">None yet (no sync)</Row>
          <Row label="Reps">{repCount == null ? "Loading…" : `All (${repCount})`}</Row>
          <Row label="Calendar">Not set</Row>
          <Row label="Sales calendar">
            <Link href="/crm/sales-calendar" className="underline">Open</Link>
          </Row>
        </Card>

        <Card title="Sync options · not used yet">
          {/* Stored for Phase 2; nothing (Sales Calendar included) reads these settings today. */}
          <Row label="Two-way sync" hint="Not used yet">
            <Toggle on={s.twoWay} onChange={(v) => set("twoWay", v)} label="Two-way sync" disabled={!loaded || !isAdmin} />
          </Row>
          <Row label="Show sales activities" hint="Not used yet">
            <Toggle on={s.showSales} onChange={(v) => set("showSales", v)} label="Show sales activities" disabled={!loaded || !isAdmin} />
          </Row>
          <Row label="Include follow-ups" hint="Not used yet">
            <Toggle on={s.includeFollowUps} onChange={(v) => set("includeFollowUps", v)} label="Include follow-ups" disabled={!loaded || !isAdmin} />
          </Row>
          <Row label="Default reminder" hint="Not used yet">
            <DashboardSelect
              aria-label="Default reminder"
              disabled={!loaded || !isAdmin}
              value={s.reminder}
              onChange={(e) => set("reminder", e.target.value)}
              className="rounded-[4px] border-[0.5px] border-[#27272A] bg-[#18181B] px-2 py-0.5 font-sans text-[12px] uppercase text-[#E4E4E7]"
            >
              {["5 min before", "15 min before", "30 min before", "1 hour before"].map((r) => (
                <option key={r}>{r}</option>
              ))}
            </DashboardSelect>
          </Row>
        </Card>

        <Card title="Phase 2 note">
          <p className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">
            Live calendar sync runs in Phase 2. Until then no calendar is connected and the sync options above are saved but not used.
          </p>
        </Card>
      </div>
      {isAdmin ? (
        <button type="button" onClick={() => void save()} disabled={!loaded || saving} className="btn-glass-surface h-8 min-w-[96px] rounded-[8px] px-4 font-sans text-[12px] uppercase">
          {saving ? "Saving…" : "Save"}
        </button>
      ) : null}
    </div>
  );
}
