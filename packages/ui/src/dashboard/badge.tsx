import * as React from "react";
import { cn } from "../lib/cn";

export type DashboardBadgeVariant =
  | "success"
  | "warning"
  | "error"
  | "info"
  | "neutral"
  | "review"
  | "operations"
  | "employee"
  | "safety"
  | "fleet"
  | "billing"
  | "customer"
  | "gold"
  | "offline";

const variantTone: Partial<
  Record<DashboardBadgeVariant, { background: string; border: string; color: string }>
> = {
  success: { background: "rgba(5,223,114,0.12)", border: "transparent", color: "#05DF72" },
  /* Pending */
  warning: { background: "rgba(255,185,0,0.12)", border: "transparent", color: "#FFB900" },
  /* Missing / Failed */
  error: { background: "rgba(255,100,103,0.12)", border: "transparent", color: "#FF6467" },
  /* Needs Review / billing alert */
  review: { background: "rgba(255,137,4,0.12)", border: "transparent", color: "#FF8904" },
  /* Offline */
  offline: { background: "#2A2040", border: "#6B5B95", color: "#C4B5FD" },
  employee: { background: "#2A2618", border: "#C4A35A", color: "#C4A35A" },
  /* Exception queue — solid red */
  safety: { background: "#FF4D4D", border: "#FF4D4D", color: "#FFFFFF" },
  /* Exception queue — muted maroon */
  billing: { background: "#3A1515", border: "#5C1F1F", color: "#FF6B6B" },
  /* Exception queue — charcoal pills */
  operations: { background: "#18181B", border: "#27272A", color: "#71717B" },
  fleet: { background: "#18181B", border: "#27272A", color: "#71717B" },
  neutral: { background: "#27272A", border: "transparent", color: "#71717B" },
  customer: { background: "#2A2618", border: "#C4A35A", color: "#C4A35A" },
  gold: { background: "#2A2618", border: "#C4A35A", color: "#C4A35A" },
};

const variantClasses: Record<DashboardBadgeVariant, string> = {
  success: "",
  warning: "",
  error: "",
  info: "border-transparent bg-info/15 text-sky-300",
  neutral: "",
  review: "",
  offline: "",
  operations: "",
  employee: "",
  safety: "",
  fleet: "",
  billing: "",
  customer: "",
  gold: "",
};

export interface DashboardBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: DashboardBadgeVariant;
  pill?: boolean;
}

export function DashboardBadge({
  variant = "neutral",
  pill = true,
  className,
  style,
  children,
  ...props
}: DashboardBadgeProps) {
  const tone = variantTone[variant];
  const label = typeof children === "string" ? children : null;

  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center border-[0.5px] font-sans text-[12px] font-normal uppercase leading-4",
        pill ? "rounded-[4px] px-1.5 py-0.5" : "rounded-[4px] px-1.5 py-0.5",
        variantClasses[variant],
        className,
      )}
      style={
        tone
          ? {
              backgroundColor: tone.background,
              borderColor: tone.border,
              color: tone.color,
              ...style,
            }
          : style
      }
      title={label ?? undefined}
      {...props}
    >
      {label ? (
        <span className="block max-w-full overflow-hidden text-ellipsis whitespace-nowrap">
          {label}
        </span>
      ) : (
        children
      )}
    </span>
  );
}
