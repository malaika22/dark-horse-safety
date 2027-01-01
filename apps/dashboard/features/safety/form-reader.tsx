"use client";

import * as React from "react";
import { DashboardPanel, cn } from "@dark-horse-safety/ui";
import { formText } from "@/features/forms/form-text";
import { FilterChip } from "@/features/records/record-list";
import { RecordEmpty } from "@/features/records/record-parts";
import { groupsOf, isRequired, kindOf, lineOf, questionText, sectionCondition, shownFields } from "@/lib/form-edit";
import type { SafetyFormField, SafetyFormSection } from "@/lib/safety-api";
import { AnswerIcon, PhoneView, answerWord, choicesText } from "./phone-view";
import { askedWhen } from "./safety-form-questions";

const isQuestion = ({ type }: SafetyFormField) => !type.startsWith("STATIC_");
/** "12 questions · up to 8 lines · only when “Hot work?” is “Yes”". */
export function sectionFacts(section: SafetyFormSection, all: SafetyFormField[]) {
  const count = shownFields(section).filter(isQuestion).length;
  const lines = Math.max(0, ...groupsOf(section).map((group) => group.count));
  const when = sectionCondition(section) && askedWhen(section.fields[0]!, all);
  return { count, lines, when: when ? when.replace(/^Asked only/, "Only") : null };
}

function Row({ field, all, whole }: { field: SafetyFormField; all: SafetyFormField[]; whole: boolean }) {
  const when = whole ? null : askedWhen(field, all);
  const choices = choicesText(field);
  const line = lineOf(field.id);
  return (
    <li className="flex gap-3 py-2.5 first:pt-0 last:pb-0">
      <span className="mt-0.5"><AnswerIcon kind={kindOf(field)} /></span>
      <div className="min-w-0 flex-1 break-words">
        <p className={cn("whitespace-pre-line", isQuestion(field) ? "text-[#FAFAFA]" : "text-[#D4D4D8]")}>
          {questionText(field).trim() ? formText(line ? questionText(field) : field.label) : <span className="text-[#FAC775]">No text yet</span>}
          {isRequired(field) ? <span className="text-[#FFB900]"><span aria-hidden> *</span><span className="sr-only"> (required)</span></span> : null}
        </p>
        {choices ? <p className="text-[13px] text-[#A1A1AA]">{choices}</p> : null}
        {when ? <p className="text-[13px] text-[#A1A1AA]">{when}</p> : null}
      </div>
      <span className="shrink-0 text-right text-[13px] text-[#A1A1AA]">{answerWord(field)}</span>
    </li>
  );
}

function ShortList({ sections }: { sections: SafetyFormSection[] }) {
  const own = React.useId();
  const all = sections.flatMap(({ fields }) => fields);
  const facts = sections.map((section) => sectionFacts(section, all));
  const go = (index: number) => {
    const heading = document.getElementById(`${own}-${index}`);
    heading?.scrollIntoView({ block: "start" });
    heading?.focus({ preventScroll: true });
  };
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
      <nav aria-label="Sections" className="hidden lg:sticky lg:top-3 lg:block">
        <ul className="max-h-[80vh] space-y-0.5 overflow-y-auto font-sans text-[14px] leading-5">
          {sections.map((section, index) => (
            <li key={section.id}>
              <button type="button" onClick={() => go(index)} className="w-full rounded-lg px-3 py-2 text-left text-[#E4E4E7] outline-none hover:bg-[#18181B] focus-visible:ring-1 focus-visible:ring-[#378ADD]">
                <span className="flex justify-between gap-2">
                  <span className="min-w-0 break-words">{formText(section.title)}</span>
                  <span className="shrink-0 tabular-nums text-[#A1A1AA]">
                    {facts[index]!.count}
                    {facts[index]!.lines ? ` × ${facts[index]!.lines} lines` : ""}
                  </span>
                </span>
                {facts[index]!.when ? <span className="block text-[12px] leading-4 text-[#A1A1AA]">{facts[index]!.when}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 space-y-4">
        {all.some(isRequired) ? (
          <p className="font-sans text-[13px] text-[#A1A1AA]">
            <span className="text-[#FFB900]">*</span> Has to be answered before the form can be sent. On lines after the first, only once the line is started.
          </p>
        ) : null}
        {sections.map((section, index) => (
          <DashboardPanel key={section.id} className="p-4 font-sans text-[14px] leading-5">
            <h2 id={`${own}-${index}`} tabIndex={-1} className="scroll-mt-3 break-words text-[16px] font-[590] text-[#FAFAFA] outline-none">{formText(section.title)}</h2>
            <p className="mb-3 text-[13px] text-[#A1A1AA]">
              {[
                `${facts[index]!.count} ${facts[index]!.count === 1 ? "question" : "questions"}`,
                facts[index]!.lines ? `up to ${facts[index]!.lines} lines, each with the same questions` : null,
                facts[index]!.when,
              ].filter(Boolean).join(" · ")}
            </p>
            <ul className="divide-y-[0.5px] divide-[#27272A]">
              {shownFields(section).map((field) => <Row key={field.id} field={field} all={all} whole={Boolean(facts[index]!.when)} />)}
            </ul>
          </DashboardPanel>
        ))}
      </div>
    </div>
  );
}

/** A form to read: the short list of its questions, or the phone as the technician sees it. `phone`: starts with the phone. */
export function FormReader({ title, sections, phone = false }: { title: string; sections: SafetyFormSection[]; phone?: boolean }) {
  const [onPhone, setOnPhone] = React.useState(phone);
  const [at, setAt] = React.useState(0);
  if (!sections.some(({ fields }) => fields.length)) return <RecordEmpty title="No questions yet" why="A form without questions can't be published." />;
  return (
    <div className="space-y-4">
      <div role="group" aria-label="How to show the form" className="flex flex-wrap gap-2">
        <FilterChip on={!onPhone} onClick={() => setOnPhone(false)}>Short list</FilterChip>
        <FilterChip on={onPhone} onClick={() => setOnPhone(true)}>As the technician sees it</FilterChip>
      </div>
      {onPhone ? <PhoneView title={title} sections={sections} at={Math.min(at, sections.length - 1)} onAt={setAt} /> : <ShortList sections={sections} />}
    </div>
  );
}
