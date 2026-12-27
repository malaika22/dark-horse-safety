"use client";

import * as React from "react";
import { DashboardPanel } from "@dark-horse-safety/ui";
import { crmApi } from "@/lib/crm-api";
import { settingsApi } from "@/lib/settings-api";
import { toastApiError, toastSuccess } from "@/lib/toast";

/**
 * CRM → Connected Calendar (Figma "Connected Calendar Settings").
 * Live calendar sync runs in Phase 2; this screen configures connection and
 * sync options. Persisted through GET/PUT /settings/calendar.
 * Connect/Disconnect only record the connection flag; the live OAuth sync is Phase 2.
 */

type State = {
  outlook: boolean;
  google: boolean;
  twoWay: boolean;
  showSales: boolean;
  includeFollowUps: boolean;
  reminder: string;
};

const DEFAULT: State = {
  outlook: false,
  google: false,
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

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">{label}</span>
      <span className="font-sans text-[12px] uppercase leading-4 text-[#E4E4E7]">{children}</span>
    </div>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`rounded-[4px] px-1.5 py-0.5 font-sans text-[11px] uppercase leading-4 ${
        on ? "bg-[#032E15] text-[#05DF72]" : "bg-[#27272A] text-[#71717B]"
      }`}
    >
      {on ? "On" : "Off"}
    </button>
  );
}

const SmallBtn = ({ children, onClick }: { children: React.ReactNode; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="btn-glass-surface h-8 min-w-[96px] rounded-[8px] px-3 font-sans text-[12px] uppercase">
    {children}
  </button>
);

export function CalendarSettingsPage() {
  const [s, setS] = React.useState<State>(DEFAULT);
  const [loaded, setLoaded] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [repCount, setRepCount] = React.useState<number | null>(null);

  // Reps the calendar covers: users who can own sales work plus reps known only by name (as the rep filters list them).
  React.useEffect(() => {
    let cancelled = false;
    Promise.all([crmApi.lookupReps(), crmApi.lookupRepNames()])
      .then(([users, names]) => {
        if (!cancelled) setRepCount(users.data.length + names.data.length);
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
          outlook: d.outlookConnected,
          google: d.googleConnected,
          twoWay: d.twoWaySync,
          showSales: d.showSalesActivities,
          includeFollowUps: d.includeFollowUps,
          reminder: d.defaultReminder,
        });
        setLoaded(true);
      })
      .catch((e) => {
        toastApiError(e);
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const set = <K extends keyof State>(k: K, v: State[K]) => setS((p) => ({ ...p, [k]: v }));

  async function save() {
    setSaving(true);
    try {
      await settingsApi.saveCalendarSettings({
        outlookConnected: s.outlook,
        googleConnected: s.google,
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
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Calendar connections">
          <div className="space-y-3">
            {[
              // Only an on/off flag is stored: there is no OAuth link or sync job yet (Phase 2).
              { key: "outlook" as const, name: "Microsoft Outlook", on: "On · not syncing yet (Phase 2)" },
              { key: "google" as const, name: "Google Calendar", on: "On · not syncing yet (Phase 2)" },
            ].map((c) => (
              <div key={c.key} className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-sans text-[12px] uppercase leading-4 text-[#E4E4E7]">{c.name}</p>
                  <p className={`font-sans text-[12px] uppercase leading-4 ${s[c.key] ? "text-[#05DF72]" : "text-[#71717B]"}`}>
                    {s[c.key] ? c.on : "Off · not connected"}
                  </p>
                </div>
                <SmallBtn onClick={() => set(c.key, !s[c.key])}>{s[c.key] ? "Turn off" : "Turn on"}</SmallBtn>
              </div>
            ))}
          </div>
        </Card>

        <Card title="Scope">
          <Row label="Synced types">Meetings, visits, follow-ups</Row>
          <Row label="Reps">{repCount == null ? "All" : `All (${repCount})`}</Row>
          <Row label="Calendar">Team sales</Row>
        </Card>

        <Card title="Sync options">
          <Row label="Two-way sync">
            <Toggle on={s.twoWay} onChange={(v) => set("twoWay", v)} label="Two-way sync" />
          </Row>
          <Row label="Show sales activities">
            <Toggle on={s.showSales} onChange={(v) => set("showSales", v)} label="Show sales activities" />
          </Row>
          <Row label="Include follow-ups">
            <Toggle on={s.includeFollowUps} onChange={(v) => set("includeFollowUps", v)} label="Include follow-ups" />
          </Row>
          <Row label="Default reminder">
            <select
              value={s.reminder}
              onChange={(e) => set("reminder", e.target.value)}
              className="rounded-[4px] border-[0.5px] border-[#27272A] bg-[#18181B] px-2 py-0.5 font-sans text-[12px] uppercase text-[#E4E4E7]"
            >
              {["5 min before", "15 min before", "30 min before", "1 hour before"].map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </Row>
        </Card>

        <Card title="Phase 2 note">
          <p className="font-sans text-[12px] uppercase leading-4 text-[#71717B]">
            Live calendar sync runs in Phase 2. This screen configures the connection and sync options.
          </p>
        </Card>
      </div>
      <button type="button" onClick={() => void save()} disabled={!loaded || saving} className="btn-glass-surface h-8 min-w-[96px] rounded-[8px] px-4 font-sans text-[12px] uppercase">
        {saving ? "Saving…" : "Save"}
      </button>
    </div>
  );
}
