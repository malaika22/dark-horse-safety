"use client";

import type { DashboardMenuItem } from "@dark-horse-safety/ui";
import { crmApi } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useCanManage } from "@/features/app-shell/managers-only";
import { useCrmDialogs } from "./use-crm-dialogs";

/** The client's stand-in for "no customer picked": it is nobody in NetSuite. */
const PLACEHOLDER_CODE = "UNASSIGNED";

/** Setting a customer's NetSuite ID, the same on the list and on the customer's page. Managers only, and only kept in this app. */
export function useCustomerNetSuite(onChanged: () => void) {
  const canManage = useCanManage();
  const { askConfirm, askPrompt, dialogs } = useCrmDialogs();

  const save = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      toastSuccess(done);
      onChanged();
    } catch (err) {
      toastApiError(err);
    }
  };
  const set = async ({ id, name, netsuiteId }: { id: string; name: string; netsuiteId?: string | null }) => {
    const typed = await askPrompt({
      title: `NetSuite ID of ${name}`,
      label: "NetSuite ID",
      placeholder: "The number in NetSuite, like 1234",
      defaultValue: netsuiteId ?? "",
      confirmLabel: "Save",
    });
    const next = typed?.trim().toUpperCase();
    if (next == null || next === (netsuiteId ?? "").toUpperCase()) return;
    if (!/^(?:\d{1,10}|NS-\d{7})$/.test(next)) {
      toastApiError(new Error("The NetSuite ID is the number NetSuite gives the customer"));
      return;
    }
    await save(() => crmApi.mapNetSuiteCustomer(id, next), "NetSuite ID saved");
  };
  const remove = async ({ id, name }: { id: string; name: string }) => {
    const ok = await askConfirm({
      title: "Remove NetSuite ID",
      description: `Take the NetSuite ID off ${name}? Only this app changes; nothing is sent to NetSuite.`,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (ok) await save(() => crmApi.unmapNetSuiteCustomer(id), "NetSuite ID removed");
  };

  return {
    dialogs,
    items: (customer: { id: string; name: string; code: string; netsuiteId?: string | null }): DashboardMenuItem[] =>
      !canManage || customer.code === PLACEHOLDER_CODE
        ? []
        : [
            { id: "netsuite-id", label: customer.netsuiteId ? "Change NetSuite ID" : "Add NetSuite ID", onSelect: () => void set(customer) },
            ...(customer.netsuiteId ? [{ id: "netsuite-id-remove", label: "Remove NetSuite ID", onSelect: () => void remove(customer) }] : []),
          ],
    /** Asks first, with the exact number. */
    matchByName: async () => {
      try {
        const { matched } = (await crmApi.autoMatchNetSuiteCustomers(true)).data;
        if (!matched) {
          toastSuccess("No customer without a NetSuite ID has the same name as one NetSuite customer");
          return;
        }
        const ok = await askConfirm({
          title: `Fill in ${matched} NetSuite ID${matched === 1 ? "" : "s"}?`,
          description: `${matched === 1 ? "One customer has" : `${matched} customers have`} no NetSuite ID, and the same name as exactly one customer in the NetSuite export. Only this app changes; nothing is sent to NetSuite.`,
          confirmLabel: "Fill in",
        });
        if (!ok) return;
        const done = (await crmApi.autoMatchNetSuiteCustomers()).data.matched;
        toastSuccess(`${done} NetSuite ID${done === 1 ? "" : "s"} filled in`);
        onChanged();
      } catch (err) {
        toastApiError(err);
      }
    },
  };
}
