import { cn } from "@dark-horse-safety/ui";
import { formatPhone } from "@/lib/crm-ui";

/** A phone number to tap and call. Text that is not one number ("ask for Joe", two numbers) shows as written. */
export function PhoneLink({ phone, className }: { phone?: string | null; className?: string }) {
  if (!phone?.trim()) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 11) return <span className={className}>{phone}</span>;
  return (
    <a href={`tel:${phone.trim().startsWith("+") ? "+" : ""}${digits}`} className={cn("action-link", className)}>
      {formatPhone(phone)}
    </a>
  );
}

export function EmailLink({ email }: { email?: string | null }) {
  return email ? (
    <a href={`mailto:${email}`} className="action-link break-all normal-case">
      {email}
    </a>
  ) : null;
}
