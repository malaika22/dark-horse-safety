"use client";

import * as React from "react";
import { useSession } from "./session-context";

/** Admins and supervisors. The API refuses everyone else, so screens hide what they can't do. */
export function useCanManage() {
  return ["ADMIN", "SUPERVISOR"].includes(useSession().user?.role?.toUpperCase() ?? "");
}

/** Managers change any price; anyone else only their own, while it waits for approval. */
export function useCanEditPrice() {
  const userId = useSession().user?.id;
  const canManage = useCanManage();
  return (rule: { approvalStatus?: string | null; ownerId?: string | null }) =>
    canManage || (rule.approvalStatus?.toUpperCase() === "PENDING" && Boolean(userId) && rule.ownerId === userId);
}

/** For a page whose only purpose is something managers do. */
export function ManagersOnly({ children }: { children: React.ReactNode }) {
  const { user } = useSession();
  const canManage = useCanManage();
  if (!user) return null;
  if (!canManage) return <p className="bg-shell p-6 font-sans text-[13px] uppercase text-[#E4E4E7]">Managers only</p>;
  return children;
}
