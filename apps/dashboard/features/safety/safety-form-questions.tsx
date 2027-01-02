"use client";

import type { DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { formText } from "@/features/forms/form-text";
import { lineOf } from "@/lib/form-edit";
import type { SafetyFormField, SafetyFormSection } from "@/lib/safety-api";

/** Whether technicians have the form, in words. */
export function formStatus(status: string): { label: string; variant: DashboardBadgeVariant } {
  if (status === "ACTIVE") return { label: "On the phones", variant: "success" };
  if (status === "DRAFT") return { label: "Draft: not on the phones", variant: "warning" };
  return { label: "Archived", variant: "neutral" };
}

/** "Asked only when “Language barrier?” is “Yes”". Null for a question that is always asked. */
export function askedWhen(field: SafetyFormField, all: SafetyFormField[]): string | null {
  if (!field.visibleWhen) return null;
  const { field: id, equals } = field.visibleWhen;
  const other = all.find((one) => one.id === id);
  const answer = equals === true ? "ticked" : equals === false ? "not ticked" : `“${formText(String(equals))}”`;
  return other ? `Asked only when “${formText(other.label)}” is ${answer}` : "Never asked: the question it depends on is not on the form";
}

/** What a technician is asked: words to read are no question, and the lines of a group ask the same again. */
export const askedQuestions = (sections: SafetyFormSection[]) =>
  sections.flatMap((section) => section.fields).filter((field) => !field.type.startsWith("STATIC_") && (lineOf(field.id)?.number ?? 1) === 1);
