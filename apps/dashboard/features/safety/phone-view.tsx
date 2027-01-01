"use client";

import * as React from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  ArrowDown01Icon,
  BarCode01Icon,
  Calendar03Icon,
  Camera01Icon,
  CheckListIcon,
  CheckmarkSquare01Icon,
  Clock01Icon,
  InformationCircleIcon,
  Location01Icon,
  PencilEdit01Icon,
  RadioButtonIcon,
  SignatureIcon,
  StarIcon,
  TextIcon,
  TextNumberSignIcon,
  ToggleOnIcon,
} from "@hugeicons/core-free-icons";
import { DashboardToolbarButton, cn } from "@dark-horse-safety/ui";
import { formText } from "@/features/forms/form-text";
import { groupsOf, hasChoices, kindLabel, kindOf, lineOf, questionText, shownFields } from "@/lib/form-edit";
import type { SafetyFormField, SafetyFormSection } from "@/lib/safety-api";
import { askedWhen } from "./safety-form-questions";

const ICONS: Record<string, IconSvgElement> = {
  NUMBER: TextNumberSignIcon,
  YES_NO: ToggleOnIcon,
  SINGLE_CHOICE: RadioButtonIcon,
  DROPDOWN: ArrowDown01Icon,
  MULTIPLE_CHOICES: CheckListIcon,
  CHECKBOX: CheckmarkSquare01Icon,
  PHOTO: Camera01Icon,
  SIGNATURE: SignatureIcon,
  DRAWING: PencilEdit01Icon,
  DATE: Calendar03Icon,
  TIME: Clock01Icon,
  GPS: Location01Icon,
  RATING: StarIcon,
  BARCODE: BarCode01Icon,
  STATIC_TEXT: InformationCircleIcon,
};

/** How a question is answered, as a small picture; the word stands next to it. */
export const AnswerIcon = ({ kind, size = 16 }: { kind: string; size?: number }) => <HugeiconsIcon icon={ICONS[kind] ?? TextIcon} size={size} strokeWidth={1.5} className="shrink-0 text-[#A1A1AA]" aria-hidden />;

/** "Photo", "Up to 3 photos". */
export function answerWord(field: SafetyFormField) {
  const most = field.validation?.maxPhotos ?? 1;
  return field.type === "PHOTO" && most > 1 ? `Up to ${most} photos` : kindLabel(kindOf(field));
}

const HINTS: Record<string, string> = { DATE: "Date", TIME: "Time", NUMBER: "Number", RATING: "Number", PHOTO: "Take a photo", SIGNATURE: "Sign here", DRAWING: "Draw here", BARCODE: "Scan the barcode", GPS: "The phone fills in where it is" };
const BIG = ["PHOTO", "SIGNATURE", "DRAWING"];
const box = "border border-[#3F3F46] text-[13px] text-[#A1A1AA]";

/** The place for the answer, empty: a picture, nothing in it can be used. */
export function AnswerPlace({ field }: { field: SafetyFormField }) {
  const kind = kindOf(field);
  if (field.type.startsWith("STATIC_")) return null;
  if (kind === "YES_NO")
    return (
      <div className="mt-2 grid max-w-[260px] grid-cols-2 gap-2">
        {field.options!.map((option) => (
          <span key={option} className={cn(box, "rounded-[8px] py-1.5 text-center text-[#E4E4E7]")}>{formText(option)}</span>
        ))}
      </div>
    );
  if (kind === "CHECKBOX" || kind === "SINGLE_CHOICE" || kind === "MULTIPLE_CHOICES") {
    const options = kind === "CHECKBOX" ? ["Yes"] : (field.options ?? []).filter((option) => option.trim());
    return (
      <ul className="mt-2 space-y-1.5">
        {options.map((option, index) => (
          <li key={index} className="flex gap-2">
            <span className={cn("mt-0.5 size-4 shrink-0 border border-[#71717A]", kind === "SINGLE_CHOICE" ? "rounded-full" : "rounded-[3px]")} />
            <span className="min-w-0 break-words">{formText(option)}</span>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className={cn(box, "mt-2 flex items-center justify-between gap-2 rounded-[8px] px-3", BIG.includes(kind) ? "h-20 justify-center border-dashed" : "min-h-9 py-1.5")}>
      <span className="min-w-0 break-words">{kind === "DROPDOWN" ? "Choose" : field.placeholder ? formText(field.placeholder) : HINTS[kind]}</span>
      {kind in ICONS ? <AnswerIcon kind={kind} /> : null}
    </div>
  );
}

export function PhoneQuestion({ field, all, marked }: { field: SafetyFormField; all: SafetyFormField[]; marked?: boolean }) {
  const when = askedWhen(field, all);
  return (
    <div data-question={field.id} data-print-keep className={cn("min-w-0 break-words rounded-[8px]", when && "border-l-2 border-[#3F3F46] pl-2.5", marked && "outline outline-2 outline-offset-4 outline-[#378ADD]")}>
      {when ? <p className="text-[12px] leading-4 text-[#A1A1AA]">{when}</p> : null}
      <p className="whitespace-pre-line">
        {questionText(field).trim() ? formText(field.label) : <span className="text-[#A1A1AA]">No text yet</span>}
        {field.required ? <span className="text-[#FFB900]"> *</span> : null}
      </p>
      <AnswerPlace field={field} />
    </div>
  );
}

/** The form as the technician gets it, one section at a time. Only a picture: nothing can be filled in. */
export function PhoneView({ title, sections, at, onAt, questionId, className }: { title: string; sections: SafetyFormSection[]; at: number; onAt: (at: number) => void; /** The question to show and mark. */ questionId?: string | null; className?: string }) {
  const screen = React.useRef<HTMLDivElement>(null);
  const section = sections[Math.min(at, sections.length - 1)];
  const all = sections.flatMap(({ fields }) => fields);
  React.useEffect(() => {
    const view = screen.current;
    if (!view) return;
    const question = questionId ? [...view.querySelectorAll<HTMLElement>("[data-question]")].find((one) => one.dataset.question === questionId) : null;
    // Only the phone scrolls, not the page.
    view.scrollTop = question ? question.offsetTop - view.clientHeight / 3 : 0;
  }, [questionId, section?.id]);
  const groups = section ? groupsOf(section) : [];
  return (
    <figure className={cn("mx-auto w-full max-w-[340px] font-sans", className)}>
      <div className="overflow-hidden rounded-[28px] border-[6px] border-[#27272A] bg-[#09090B] text-[14px] leading-5 text-[#E4E4E7]">
        <div className="border-b-[0.5px] border-[#27272A] px-4 pb-3 pt-4">
          <p className="truncate text-[13px] text-[#A1A1AA]">{formText(title) || "No name yet"}</p>
          <p className="break-words text-[16px] font-[590] leading-5 text-[#FAFAFA]">{section ? formText(section.title) || "No name yet" : "No questions yet"}</p>
        </div>
        <div ref={screen} tabIndex={0} role="group" aria-label="Picture of the phone" className="relative h-[460px] space-y-4 overflow-y-auto px-4 py-4 outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#378ADD]">
          {section?.fields.length ? null : <p className="text-[#A1A1AA]">No questions in this section yet.</p>}
          {section ? shownFields(section).map((field) => <PhoneQuestion key={field.id} field={field} all={all} marked={field.id === questionId} />) : null}
          {groups.map(({ group, count }) => (
            <p key={group} className="rounded-[8px] border border-dashed border-[#3F3F46] px-3 py-2 text-[13px] text-[#A1A1AA]">
              Up to {count} lines: “{formText(questionText(section!.fields.find((field) => lineOf(field.id)?.group === group)!))}” and what follows can be filled in {count} times.
            </p>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 border-t-[0.5px] border-[#27272A] px-3 py-3">
          <DashboardToolbarButton disabled={at <= 0} onClick={() => onAt(at - 1)}>Back</DashboardToolbarButton>
          <span className="text-[13px] tabular-nums text-[#A1A1AA]">{sections.length ? `${at + 1} of ${sections.length}` : ""}</span>
          <DashboardToolbarButton disabled={at >= sections.length - 1} onClick={() => onAt(at + 1)}>Next</DashboardToolbarButton>
        </div>
      </div>
      <figcaption className="mt-2 text-center text-[13px] text-[#A1A1AA]">Only a picture: nothing can be filled in here.</figcaption>
    </figure>
  );
}

/** The choices, when they say more than Yes and No. */
export const choicesText = (field: SafetyFormField) => (hasChoices(field) && kindOf(field) !== "YES_NO" ? (field.options ?? []).filter((option) => option.trim()).map((option) => formText(option)).join(", ") || "No choices yet" : null);
