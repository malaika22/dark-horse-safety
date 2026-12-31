"use client";

import * as React from "react";
import Link from "next/link";
import {
  DashboardSelect,
  DashboardBadge,
  DashboardFilterTabs,
  DashboardListToolbar,
  DashboardModal,
  DashboardPagination,
  DashboardPanel,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardToolbarButton,
  cn,
  useConfirm,
  type DashboardMenuItem,
} from "@dark-horse-safety/ui";
import {
  fleetApi,
  type EquipmentRule,
  type EquipmentRuleGroup,
  type EquipmentRulesInsights,
  type EquipmentRulesKpiCell,
} from "@/lib/fleet-api";
import { crmApi } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";
import { useDebouncedValue, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { useSession } from "@/features/app-shell/session-context";
import { FigureRow, onlyFilter, type Figure } from "@/features/records/figures";
import { LinesSkeleton, PanelBones, TileBones } from "@/features/loading/skeletons";

const LIST_DEFAULTS = { status: "", view: "grouped", page: "1", size: "25" };

const LOOKS: Array<Pick<Figure, "kind">> = [{ kind: "rule" }, { kind: "job" }, { kind: "stopped" }, { kind: "customer" }];

const STATUS_TABS = [
  { id: "", label: "All" },
  { id: "ACTIVE", label: "Active" },
  { id: "INACTIVE", label: "Inactive" },
];

function enforcementBadge(tone: string) {
  if (tone === "danger") return "error" as const;
  if (tone === "warning") return "warning" as const;
  return "neutral" as const;
}

function GhostBtn({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="rounded-lg px-3 py-2 font-sans text-[13px] font-normal uppercase text-[#A1A1AA] transition-colors hover:text-[#E4E4E7] disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function RequiredEquipmentRulesPage() {
  const { user } = useSession();
  // Same as the API's ManagerGuard on create / edit / deactivate / copy / override.
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [confirm, confirmDialog] = useConfirm();
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [kpi, setKpi] = React.useState<EquipmentRulesKpiCell[]>([]);
  const [groups, setGroups] = React.useState<EquipmentRuleGroup[]>([]);
  const [insights, setInsights] =
    React.useState<EquipmentRulesInsights | null>(null);
  const [q, setQ] = useUrlSearch();
  const query = useDebouncedValue(q.trim());
  const [params, setParams] = useUrlParams(LIST_DEFAULTS);
  const groupByJobType = params.view !== "flat";
  const page = Number(params.page) || 1;
  const pageSize = Number(params.size) || 25;
  const setPage = (next: number) => setParams({ page: String(next) });
  const [collapsed, setCollapsed] = React.useState<Record<string, boolean>>({});
  const [total, setTotal] = React.useState(0);
  const [jobTypes, setJobTypes] = React.useState<Array<{ jobType: string; workOrders: number }>>([]);

  const [addOpen, setAddOpen] = React.useState(false);
  const [editRule, setEditRule] = React.useState<EquipmentRule | null>(null);
  const [copyRule, setCopyRule] = React.useState<EquipmentRule | null>(null);
  const [overrideRule, setOverrideRule] =
    React.useState<EquipmentRule | null>(null);
  const [testRule, setTestRule] = React.useState<EquipmentRule | null>(null);
  const [affectedRule, setAffectedRule] =
    React.useState<EquipmentRule | null>(null);
  const [affectedTotal, setAffectedTotal] = React.useState(0);
  const [affectedItems, setAffectedItems] = React.useState<
    Array<{
      id: string;
      code: string;
      customerName: string;
      title: string;
      status: string;
    }>
  >([]);

  const [formEquipment, setFormEquipment] = React.useState("");
  const [formJobType, setFormJobType] = React.useState("");
  const [formQty, setFormQty] = React.useState(1);
  const [formPer, setFormPer] = React.useState("JOB");
  const [formEnforcement, setFormEnforcement] =
    React.useState("BLOCKS_DISPATCH");
  const [formSubstitutes, setFormSubstitutes] = React.useState("");
  const [formCondition, setFormCondition] = React.useState("");
  const [copyJobType, setCopyJobType] = React.useState("");
  const [customerId, setCustomerId] = React.useState("");
  const [customerQ, setCustomerQ] = React.useState("");
  const customerQuery = useDebouncedValue(customerQ.trim());
  const [overrideQty, setOverrideQty] = React.useState("");
  const [customers, setCustomers] = React.useState<
    Array<{ id: string; name: string }>
  >([]);
  const [testWoId, setTestWoId] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [listRes, kpiRes, insightsRes] = await Promise.all([
        fleetApi.listEquipmentRules({
          page,
          pageSize,
          q: query || undefined,
          status: params.status || undefined,
          sort: "jobType",
        }),
        fleetApi.equipmentRulesKpi(),
        fleetApi.equipmentRulesInsights(),
      ]);
      setGroups(listRes.data.groups ?? []);
      setTotal(listRes.data.total ?? 0);
      setKpi(kpiRes.data.cells ?? []);
      setInsights(insightsRes.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, query, params.status]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  React.useEffect(() => {
    void fleetApi
      .equipmentRuleJobTypes()
      .then((res) => setJobTypes(res.data.items))
      .catch(toastApiError);
  }, []);

  // Override dialog: customers found by name (752 of them), not the first 50.
  React.useEffect(() => {
    if (!overrideRule) return;
    let alive = true;
    void crmApi
      .listCustomers({ page: 1, pageSize: 20, q: customerQuery || undefined })
      .then((cust) => {
        if (alive) setCustomers((cust.data.items ?? []).map((c: { id: string; name: string }) => ({ id: c.id, name: c.name })));
      })
      .catch(toastApiError);
    return () => {
      alive = false;
    };
  }, [overrideRule, customerQuery]);

  function openAdd(jobType?: string) {
    setEditRule(null);
    setFormEquipment("");
    setFormJobType(jobType ?? "");
    setFormCondition("");
    setFormQty(1);
    setFormPer("JOB");
    setFormEnforcement("BLOCKS_DISPATCH");
    setFormSubstitutes("");
    setAddOpen(true);
  }

  function openEdit(rule: EquipmentRule) {
    setEditRule(rule);
    setFormEquipment(rule.equipment);
    setFormJobType(rule.jobType);
    setFormQty(rule.qty);
    setFormPer(rule.per);
    setFormEnforcement(rule.enforcement);
    setFormSubstitutes(rule.substitutes ?? "");
    setFormCondition(rule.condition ?? "");
    setAddOpen(true);
  }

  async function saveRule() {
    if (!formEquipment.trim() || !formJobType.trim()) {
      toastApiError(new Error("Equipment and job type are required"));
      return;
    }
    setBusy(true);
    try {
      if (editRule) {
        await fleetApi.updateEquipmentRule(editRule.id, {
          equipment: formEquipment.trim(),
          jobType: formJobType.trim(),
          qty: formQty,
          per: formPer,
          enforcement: formEnforcement,
          substitutes: formSubstitutes.trim(),
          condition: formCondition.trim(),
        });
        toastSuccess("Rule updated");
      } else {
        await fleetApi.createEquipmentRule({
          equipment: formEquipment.trim(),
          jobType: formJobType.trim(),
          qty: formQty,
          per: formPer,
          enforcement: formEnforcement,
          substitutes: formSubstitutes.trim() || undefined,
          condition: formCondition.trim() || undefined,
        });
        toastSuccess("Rule created");
      }
      setAddOpen(false);
      await reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function deactivate(rule: EquipmentRule) {
    if (!(await confirm(`Deactivate ${rule.code} ${rule.equipment} for ${rule.jobType}?`, { confirmLabel: "Deactivate", destructive: true }))) return;
    setBusy(true);
    try {
      await fleetApi.deactivateEquipmentRule(rule.id);
      toastSuccess("Rule deactivated");
      await reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function reactivate(rule: EquipmentRule) {
    setBusy(true);
    try {
      await fleetApi.updateEquipmentRule(rule.id, { status: "ACTIVE" });
      toastSuccess("Rule reactivated");
      await reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitCopy() {
    if (!copyRule || !copyJobType.trim()) return;
    setBusy(true);
    try {
      await fleetApi.copyEquipmentRule(copyRule.id, copyJobType.trim());
      toastSuccess(`Copied to ${copyJobType}`);
      setCopyRule(null);
      await reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitOverride() {
    const qty = Number(overrideQty);
    if (!overrideRule || !customerId) return;
    if (!Number.isInteger(qty) || qty < 1) {
      toastApiError(new Error("Enter the customer's quantity (1 or more)"));
      return;
    }
    setBusy(true);
    try {
      await fleetApi.addCustomerOverride(overrideRule.id, { customerId, qty });
      toastSuccess("Customer override added");
      setOverrideRule(null);
      await reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitTest() {
    if (!testRule || !testWoId.trim()) return;
    setBusy(true);
    try {
      const res = await fleetApi.testEquipmentRule(testRule.id, testWoId.trim());
      toastSuccess(res.data.result);
      setTestRule(null);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function openAffected(rule: EquipmentRule) {
    setAffectedRule(rule);
    try {
      const res = await fleetApi.affectedWorkOrders(rule.id);
      setAffectedItems(res.data.items);
      setAffectedTotal(res.data.total);
    } catch (err) {
      toastApiError(err);
      setAffectedItems([]);
      setAffectedTotal(0);
    }
  }

  const flatRules = groups.flatMap((g) => g.rules);
  const displayGroups = groupByJobType
    ? groups
    : [{ jobType: "All Rules", count: flatRules.length, rules: flatRules }];

  // The real job types, plus a rule's own if it isn't one of them.
  const jobTypeOptions = (current: string) => {
    const names = jobTypes.map((j) => j.jobType);
    return current && !names.includes(current.toUpperCase()) ? [current, ...names] : names;
  };

  function ruleActions(rule: EquipmentRule): DashboardMenuItem[] {
    const items: DashboardMenuItem[] = [
      {
        id: "test",
        label: "Test Against a Work Order",
        onSelect: () => {
          setTestWoId("");
          setTestRule(rule);
        },
      },
      {
        id: "affected",
        label: "View Affected Work Orders",
        onSelect: () => void openAffected(rule),
      },
    ];
    if (!canManage) return items;
    items.unshift(
      { id: "edit", label: "Edit Rule", onSelect: () => openEdit(rule) },
      {
        id: "override",
        label: "Add Customer Override",
        onSelect: () => {
          setCustomerId("");
          setCustomerQ("");
          setOverrideQty(String(rule.qty));
          setOverrideRule(rule);
        },
      },
      {
        id: "copy",
        label: "Copy to Another Job Type",
        onSelect: () => {
          setCopyJobType("");
          setCopyRule(rule);
        },
      },
    );
    items.push(
      rule.status === "ACTIVE"
        ? { id: "deactivate", label: "Deactivate Rule", destructive: true, onSelect: () => void deactivate(rule) }
        : { id: "reactivate", label: "Reactivate Rule", onSelect: () => void reactivate(rule) },
    );
    return items;
  }

  const fieldClass =
    "w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none";
  const labelClass =
    "font-sans text-[12px] font-normal uppercase text-[#A1A1AA]";

  return (
    <div className="space-y-4 bg-shell p-5">
      {confirmDialog}
      <div className="rounded-lg border-[0.5px] border-[#E8C547]/40 bg-[#3A3218] px-4 py-3 font-sans text-[12px] uppercase leading-relaxed text-[#E8C547]">
        Rules are recorded here only. Dispatch, truck checkout and truck readiness don&apos;t check them yet, so
        &quot;Blocks Dispatch&quot; blocks nothing today.
      </div>
      {error ? (
        <div className="rounded-lg border-[0.5px] border-[#B84A4A]/50 bg-[#2A1212] px-4 py-3 font-sans text-[13px] uppercase text-[#E86A6A]">
          {error}{" "}
          <button type="button" className="underline" onClick={() => void reload()}>
            Retry
          </button>
        </div>
      ) : null}

      {kpi.length ? (
        <FigureRow
          figures={kpi.map(({ title, value, meta }, index) => ({
            ...LOOKS[index],
            label: title,
            value,
            note: meta,
            // Only the active rules are a filter of this list.
            ...(index ? null : onlyFilter({ status: "" }, params, q, ({ status }) => { setParams({ status, page: "1" }); setQ(""); })({ status: "ACTIVE" })),
          }))}
        />
      ) : loading ? (
        <TileBones kind="list" count={4} />
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-4">
          <DashboardFilterTabs
            tabs={STATUS_TABS}
            value={params.status}
            onChange={(status) => setParams({ status, page: "1" })}
          />

          <DashboardListToolbar
            search={
              <DashboardSearchInput
                value={q}
                onChange={(e) => {
                  setPage(1);
                  setQ(e.target.value);
                }}
                placeholder="Search equipment, job type, substitute or code"
              />
            }
            actions={
              <>
                <DashboardToolbarButton
                  onClick={() => setParams({ view: groupByJobType ? "flat" : "grouped" })}
                >
                  {groupByJobType ? "Ungroup" : "Group by Job Type"}
                </DashboardToolbarButton>
                {canManage ? (
                  <DashboardToolbarButton
                    variant="primary"
                    onClick={() => openAdd()}
                  >
                    + Add Rule
                  </DashboardToolbarButton>
                ) : null}
              </>
            }
          />

          <div className="overflow-x-auto rounded-lg border-[0.5px] border-[#18181B] bg-[#18181B]">
            <div className="lg:min-w-[960px]">
            <div className="hidden grid-cols-[minmax(140px,1.4fr)_48px_88px_140px_minmax(120px,1fr)_minmax(110px,1fr)_minmax(100px,1fr)_88px_40px] gap-2 border-b-[0.5px] border-[#18181B] px-3 py-2 text-[12px] uppercase text-[#A1A1AA] lg:grid">
              <span>Equipment</span>
              <span>Qty</span>
              <span>Per</span>
              <span>Enforcement</span>
              <span>Substitutes</span>
              <span>Applies To</span>
              <span>Condition</span>
              <span>Status</span>
              <span />
            </div>

            {loading && !groups.length ? (
              <LinesSkeleton what="rules" lines={8} className="px-3 py-3" />
            ) : null}

            {!loading && !flatRules.length ? (
              <p className="px-4 py-8 text-center font-sans text-[13px] uppercase text-[#A1A1AA]">
                {query
                  ? `No rules match "${query}"`
                  : params.status
                    ? `No ${params.status.toLowerCase()} rules`
                    : "No required-equipment rules yet. None came with the client data; add them here."}
              </p>
            ) : null}

            {(flatRules.length ? displayGroups : []).map((group) => {
              const isCollapsed = collapsed[group.jobType] === true;
              return (
                <div key={group.jobType} className="border-b-[0.5px] border-[#18181B] last:border-b-0">
                  {groupByJobType ? (
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsed((prev) => ({
                          ...prev,
                          [group.jobType]: !isCollapsed,
                        }))
                      }
                      className="flex w-full items-center justify-between bg-[#141414] px-3 py-2.5 text-left"
                    >
                      <span className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
                        {group.jobType}{" "}
                        <span className="text-[#A1A1AA]">({group.count})</span>
                      </span>
                      <span className="text-[#A1A1AA]">
                        {isCollapsed ? "▸" : "▾"}
                      </span>
                    </button>
                  ) : null}

                  {!isCollapsed
                    ? group.rules.map((rule) => (
                        <div
                          key={rule.id}
                          className="grid grid-cols-1 gap-2 border-t-[0.5px] border-[#27272A] px-3 py-3 lg:grid-cols-[minmax(140px,1.4fr)_48px_88px_140px_minmax(120px,1fr)_minmax(110px,1fr)_minmax(100px,1fr)_88px_40px] lg:items-center"
                        >
                          <div>
                            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                              {rule.equipment}
                            </p>
                            <p className="mt-0.5 font-sans text-[12px] uppercase text-[#A1A1AA]">
                              {rule.code}
                            </p>
                          </div>
                          <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                            {rule.qty}
                          </p>
                          <p className="font-sans text-[13px] uppercase text-[#C8C8C8]">
                            {rule.perLabel}
                          </p>
                          <div>
                            <DashboardBadge
                              variant={enforcementBadge(rule.enforcementTone)}
                            >
                              {rule.enforcementLabel}
                            </DashboardBadge>
                          </div>
                          <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                            {rule.substitutes ?? "—"}
                          </p>
                          <div>
                            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                              {rule.appliesTo}
                            </p>
                            {rule.overrides.map((o) => (
                              <Link
                                key={o.customerId}
                                href={`/crm/accounts/${o.customerId}`}
                                className="mt-0.5 block font-sans text-[12px] uppercase text-[#6BA3FF] hover:underline"
                                title={`Qty ${o.qty} (standard ${o.standardQty})`}
                              >
                                {o.customerName}: Qty {o.qty}
                              </Link>
                            ))}
                          </div>
                          <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                            {rule.condition ?? "—"}
                          </p>
                          <div>
                            <DashboardBadge
                              variant={
                                rule.status === "ACTIVE" ? "success" : "neutral"
                              }
                            >
                              {rule.statusLabel}
                            </DashboardBadge>
                          </div>
                          <div className="flex justify-end">
                            <DashboardRowActionMenu
                              items={ruleActions(rule)}
                            />
                          </div>
                        </div>
                      ))
                    : null}

                  {groupByJobType && !isCollapsed && canManage ? (
                    <button
                      type="button"
                      onClick={() => openAdd(group.jobType)}
                      className="w-full border-t-[0.5px] border-[#27272A] px-3 py-2 text-left font-sans text-[12px] uppercase text-[#6BA3FF] hover:bg-[#141414]"
                    >
                      + Add Rule to {group.jobType}
                    </button>
                  ) : null}
                </div>
              );
            })}
            </div>
          </div>

          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={setPage}
            onPageSizeChange={(n) => setParams({ size: String(n), page: "1" })}
          />
        </div>

        {insights || !loading ? (
          <aside className="space-y-4">
            <DashboardPanel className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
                  Currently Blocking
                </h3>
                <span className="rounded-md bg-[#3A1C1C] px-2 py-0.5 font-sans text-[12px] uppercase text-[#E86A6A]">
                  {insights?.currentlyBlocking.count ?? 0} WOs
                </span>
              </div>
              <ul className="space-y-3">
                {(insights?.currentlyBlocking.items ?? []).map((item) => (
                  <li key={item.id}>
                    <Link
                      href={`/operations/work-orders/${item.id}`}
                      className="font-sans text-[13px] uppercase text-[#E4E4E7] hover:underline"
                    >
                      {item.code}
                    </Link>
                    <p className="mt-0.5 font-sans text-[12px] uppercase text-[#E86A6A]">
                      {item.missing}
                    </p>
                    <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                      {item.dateLabel} · {item.customerName}
                    </p>
                  </li>
                ))}
              </ul>
              {!insights?.currentlyBlocking.items?.length ? (
                <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                  No equipment check records yet
                </p>
              ) : null}
              {insights?.currentlyBlocking.inventoryNote ? (
                <div className="mt-3 rounded-lg border-[0.5px] border-[#E8C547]/40 bg-[#3A3218] px-3 py-2 font-sans text-[12px] uppercase leading-relaxed text-[#E8C547]">
                  {insights.currentlyBlocking.inventoryNote}
                </div>
              ) : null}
            </DashboardPanel>

            <DashboardPanel className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
                  Coverage Gaps
                </h3>
                <span className="rounded-md bg-[#3A3218] px-2 py-0.5 font-sans text-[12px] uppercase text-[#E8C547]">
                  {insights?.coverageGaps.count ?? 0} Uncovered
                </span>
              </div>
              {(insights?.coverageGaps.items ?? []).map((gap) => (
                <div key={gap.jobType} className="mb-3">
                  <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                    {gap.jobType}
                  </p>
                  <p className="mt-1 font-sans text-[12px] uppercase text-[#A1A1AA]">
                    {gap.message}
                  </p>
                  {canManage ? (
                    <button
                      type="button"
                      onClick={() => openAdd(gap.jobType)}
                      className="mt-2 font-sans text-[12px] uppercase text-[#6BA3FF] hover:underline"
                    >
                      + Add Rules
                    </button>
                  ) : null}
                </div>
              ))}
              {!insights?.coverageGaps.items?.length ? (
                <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                  All job types covered
                </p>
              ) : null}
            </DashboardPanel>

            <DashboardPanel className="p-4">
              <h3 className="mb-3 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
                {insights?.mostMissed.title ?? "Most-Missed by Truck"}
              </h3>
              <ul className="space-y-3">
                {(insights?.mostMissed.items ?? []).map((row) => (
                  <li key={`${row.truck}-${row.driver}`}>
                    <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                      {row.truck} — {row.driver}
                    </p>
                    {row.items.map((it) => (
                      <p
                        key={it.equipment}
                        className="mt-0.5 font-sans text-[12px] uppercase text-[#A1A1AA]"
                      >
                        {it.equipment} ({it.absences} Absences)
                      </p>
                    ))}
                  </li>
                ))}
              </ul>
              {!insights?.mostMissed.items?.length ? (
                <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                  No missed-equipment records yet
                </p>
              ) : null}
            </DashboardPanel>
          </aside>
        ) : (
          <aside className="space-y-4">
            <PanelBones icon={false} lines={3} />
            <PanelBones icon={false} lines={3} />
            <PanelBones icon={false} lines={3} />
          </aside>
        )}
      </div>

      <DashboardModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={editRule ? "Edit Rule" : "Add Rule"}
        widthClassName="max-w-[520px]"
        footer={
          <div className="flex w-full justify-end gap-2">
            <GhostBtn disabled={busy} onClick={() => setAddOpen(false)}>
              Cancel
            </GhostBtn>
            <PayrollPrimaryButton disabled={busy} onClick={() => void saveRule()}>
              {editRule ? "Save" : "Add Rule"}
            </PayrollPrimaryButton>
          </div>
        }
      >
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className={labelClass}>Equipment</span>
            <input
              className={fieldClass}
              value={formEquipment}
              onChange={(e) => setFormEquipment(e.target.value)}
            />
          </label>
          <label className="block space-y-1">
            <span className={labelClass}>Job Type</span>
            <DashboardSelect
              className={fieldClass}
              value={formJobType}
              onChange={(e) => setFormJobType(e.target.value)}
            >
              <option value="">Select job type</option>
              {jobTypeOptions(formJobType).map((j) => (
                <option key={j} value={j}>
                  {j}
                </option>
              ))}
            </DashboardSelect>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className={labelClass}>Qty</span>
              <input
                type="number"
                min={1}
                className={fieldClass}
                value={formQty}
                onChange={(e) => setFormQty(Number(e.target.value) || 1)}
              />
            </label>
            <label className="block space-y-1">
              <span className={labelClass}>Per</span>
              <DashboardSelect
                className={fieldClass}
                value={formPer}
                onChange={(e) => setFormPer(e.target.value)}
              >
                <option value="JOB">Job</option>
                <option value="TECHNICIAN">Technician</option>
                <option value="TRUCK">Truck</option>
              </DashboardSelect>
            </label>
          </div>
          <label className="block space-y-1">
            <span className={labelClass}>Enforcement</span>
            <DashboardSelect
              className={fieldClass}
              value={formEnforcement}
              onChange={(e) => setFormEnforcement(e.target.value)}
            >
              <option value="BLOCKS_DISPATCH">Blocks Dispatch</option>
              <option value="WARNING">Warning</option>
              <option value="INFORMATIONAL">Informational</option>
            </DashboardSelect>
          </label>
          <label className="block space-y-1">
            <span className={labelClass}>Substitutes</span>
            <input
              className={fieldClass}
              value={formSubstitutes}
              onChange={(e) => setFormSubstitutes(e.target.value)}
            />
          </label>
          <label className="block space-y-1">
            <span className={labelClass}>Condition</span>
            <input
              className={fieldClass}
              value={formCondition}
              placeholder="E.G. ONLY WHEN H2S IS PRESENT"
              onChange={(e) => setFormCondition(e.target.value)}
            />
          </label>
        </div>
      </DashboardModal>

      <DashboardModal
        open={!!copyRule}
        onClose={() => setCopyRule(null)}
        title="Copy to Another Job Type"
        widthClassName="max-w-[440px]"
        footer={
          <div className="flex w-full justify-end gap-2">
            <GhostBtn disabled={busy} onClick={() => setCopyRule(null)}>
              Cancel
            </GhostBtn>
            <PayrollPrimaryButton disabled={busy} onClick={() => void submitCopy()}>
              Copy Rule
            </PayrollPrimaryButton>
          </div>
        }
      >
        <label className="block space-y-1">
          <span className={labelClass}>Target Job Type</span>
          <DashboardSelect
            className={fieldClass}
            value={copyJobType}
            onChange={(e) => setCopyJobType(e.target.value)}
          >
            <option value="">Select job type</option>
            {jobTypeOptions("")
              .filter((j) => j !== copyRule?.jobType.toUpperCase())
              .map((j) => (
                <option key={j} value={j}>
                  {j}
                </option>
              ))}
          </DashboardSelect>
        </label>
      </DashboardModal>

      <DashboardModal
        open={!!overrideRule}
        onClose={() => setOverrideRule(null)}
        title="Add Customer Override"
        widthClassName="max-w-[440px]"
        footer={
          <div className="flex w-full justify-end gap-2">
            <GhostBtn disabled={busy} onClick={() => setOverrideRule(null)}>
              Cancel
            </GhostBtn>
            <PayrollPrimaryButton
              disabled={busy}
              onClick={() => void submitOverride()}
            >
              Add Override
            </PayrollPrimaryButton>
          </div>
        }
      >
        <label className="mb-3 block space-y-1">
          <span className={labelClass}>Find customer</span>
          <input
            className={fieldClass}
            value={customerQ}
            placeholder="Customer name"
            onChange={(e) => setCustomerQ(e.target.value)}
          />
        </label>
        <label className="mb-3 block space-y-1">
          <span className={labelClass}>Customer</span>
          <DashboardSelect
            className={fieldClass}
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
          >
            <option value="">Select customer</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </DashboardSelect>
        </label>
        <label className="block space-y-1">
          <span className={labelClass}>
            Qty for this customer (standard {overrideRule?.qty})
          </span>
          <input
            type="number"
            min={1}
            className={fieldClass}
            value={overrideQty}
            onChange={(e) => setOverrideQty(e.target.value)}
          />
        </label>
      </DashboardModal>

      <DashboardModal
        open={!!testRule}
        onClose={() => setTestRule(null)}
        title="Test Against a Work Order"
        widthClassName="max-w-[440px]"
        footer={
          <div className="flex w-full justify-end gap-2">
            <GhostBtn disabled={busy} onClick={() => setTestRule(null)}>
              Cancel
            </GhostBtn>
            <PayrollPrimaryButton disabled={busy} onClick={() => void submitTest()}>
              Run Test
            </PayrollPrimaryButton>
          </div>
        }
      >
        <label className="block space-y-1">
          <span className={labelClass}>Work Order Number</span>
          <input
            className={fieldClass}
            value={testWoId}
            placeholder="E.G. 19000000"
            onChange={(e) => setTestWoId(e.target.value)}
          />
        </label>
        <p className="mt-2 font-sans text-[12px] uppercase text-[#A1A1AA]">
          Shows whether the rule applies to the work order&apos;s job type. Equipment on a job isn&apos;t recorded, so
          it can&apos;t say whether the equipment is there.
        </p>
      </DashboardModal>

      <DashboardModal
        open={!!affectedRule}
        onClose={() => setAffectedRule(null)}
        title="Affected Work Orders"
        widthClassName="max-w-[520px]"
        footer={
          <div className="flex w-full justify-end">
            <PayrollPrimaryButton onClick={() => setAffectedRule(null)}>
              Done
            </PayrollPrimaryButton>
          </div>
        }
      >
        <p className="mb-3 font-sans text-[12px] uppercase text-[#A1A1AA]">
          {affectedRule?.equipment} · {affectedRule?.jobType}
          {affectedTotal ? ` · ${affectedItems.length} most recent of ${affectedTotal.toLocaleString("en-US")}` : ""}
        </p>
        <ul className="space-y-2">
          {affectedItems.map((item) => (
            <li
              key={item.id}
              className="rounded-lg border-[0.5px] border-[#18181B] bg-[#141414] px-3 py-2"
            >
              <Link
                href={`/operations/work-orders/${item.id}`}
                className={cn(
                  "font-sans text-[13px] uppercase text-[#E4E4E7] hover:underline",
                )}
              >
                {item.code}
              </Link>
              <p className="mt-0.5 font-sans text-[12px] uppercase text-[#A1A1AA]">
                {item.customerName} · {item.title}
              </p>
            </li>
          ))}
          {!affectedItems.length ? (
            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
              No affected work orders
            </p>
          ) : null}
        </ul>
      </DashboardModal>
    </div>
  );
}
