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
  success: { background: "#173404", border: "transparent", color: "#C0DD97" },
  /* Somebody has to act */
  warning: { background: "#412402", border: "transparent", color: "#FAC775" },
  /* Missing / Failed */
  error: { background: "#460809", border: "transparent", color: "#FF6467" },
  /* Needs Review / billing alert */
  review: { background: "#441306", border: "transparent", color: "#FF8904" },
  /* Offline */
  offline: { background: "#2F0D68", border: "transparent", color: "#A684FF" },
  employee: { background: "#2A2618", border: "#C4A35A", color: "#C4A35A" },
  /* Exception queue — solid red */
  safety: { background: "#460809", border: "transparent", color: "#FF6467" },
  /* Exception queue — muted maroon */
  billing: { background: "#460809", border: "transparent", color: "#FF6467" },
  /* Exception queue — charcoal pills */
  operations: { background: "#2A2A2F", border: "transparent", color: "#C4C4CC" },
  fleet: { background: "#2A2A2F", border: "transparent", color: "#C4C4CC" },
  neutral: { background: "#2A2A2F", border: "transparent", color: "#C4C4CC" },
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
}

export function DashboardBadge({
  variant = "neutral",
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
        "inline-flex max-w-full items-center rounded-md border-[0.5px] px-2 py-0.5 font-sans text-[12px] font-normal uppercase readable:normal-case leading-4",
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
